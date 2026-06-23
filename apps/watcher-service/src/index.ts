import "dotenv/config";
import { prismaClient } from "@repo/db";
import { myQueue } from "@repo/queue";
import Docker from "dockerode";

const BATCH_SIZE = 10;
const isWindows = process.platform === "win32";
const docker = new Docker(
  isWindows
    ? { socketPath: "//./pipe/docker_engine" }
    : { socketPath: "/var/run/docker.sock" }
);

async function performHttpCheck(url: string, timeoutMs: number): Promise<boolean> {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeoutId);
        return res.status >= 200 && res.status < 300;
    } catch (e) {
        return false;
    }
}

async function watchService() {
    try {
        // atomically pick some pending rows.
        const pendingRows = await prismaClient.$transaction(async tx => {
            const rows = await tx.outbox_Service.findMany({
                where: { status: "PENDING" },
                orderBy: { 'createdAt': "asc" },
                take: BATCH_SIZE
            });

            if (rows.length === 0) return [];

            const ids = rows.map((r) => r.id);

            await tx.outbox_Service.updateMany({
                where: { id: { in: ids } },
                data: { status: "PROCESSING", processedAt: new Date() },
            });
            console.log("done transaction");
            return rows;
        });

        // Pushing picked Entries from db to queue
        if (pendingRows.length > 0) {
            console.log("putting stuff into queue...");
            for (const row of pendingRows) {
                await myQueue.add('service-process', { serviceId: row.serviceId });
            }
            console.log("done putting stuff into queue...");
        }
    } catch (error) {
        console.error("Error in watcher outbox check:", error);
    }
}

async function runHealthCheckAndSelfHealing() {
    try {
        const services = await prismaClient.services.findMany();
        const containers = await docker.listContainers({ all: true });

        for (const svc of services) {
            if (!svc.healthCheck) continue;

            const hc = svc.healthCheck as { path?: string; port?: number; interval?: number; timeout?: number };
            const path = hc.path || "/";
            const timeout = (hc.timeout || 5) * 1000;

            const serviceContainers = containers.filter(c => c.Labels["service_id"] === svc.id);

            for (const c of serviceContainers) {
                let isHealthy = true;

                if (c.State !== "running") {
                    isHealthy = false;
                    console.log(`[Watcher] Container ${c.Id} for service ${svc.name} is in state ${c.State} (not running)`);
                } else {
                    // Find host port mapping
                    let hostPort: number | null = null;
                    if (c.Ports && c.Ports.length > 0) {
                        if (hc.port) {
                            const portBinding = c.Ports.find(p => p.PrivatePort === hc.port);
                            if (portBinding && portBinding.PublicPort) {
                                hostPort = portBinding.PublicPort;
                            }
                        } else {
                            // Default to first port binding
                            const portBinding = c.Ports.find(p => p.PublicPort);
                            if (portBinding && portBinding.PublicPort) {
                                hostPort = portBinding.PublicPort;
                            }
                        }
                    }

                    if (hostPort) {
                        const url = `http://localhost:${hostPort}${path}`;
                        const ok = await performHttpCheck(url, timeout);
                        if (!ok) {
                            isHealthy = false;
                            console.log(`[Watcher] Container ${c.Id} for service ${svc.name} failed HTTP health check at ${url}`);
                        }
                    } else if (hc.port) {
                        isHealthy = false;
                        console.log(`[Watcher] Container ${c.Id} for service ${svc.name} has no port binding for ${hc.port}`);
                    }
                }

                if (!isHealthy) {
                    console.log(`[Self-Healing] Removing unhealthy/dead container ${c.Id} for service ${svc.name}...`);
                    try {
                        const containerInstance = docker.getContainer(c.Id);
                        try {
                            await containerInstance.stop({ t: 2 });
                        } catch (e) { }
                        await containerInstance.remove({ force: true });

                        // Trigger reconciliation
                        await prismaClient.outbox_Service.create({
                            data: {
                                serviceId: svc.id,
                                status: "PENDING"
                            }
                        });
                        console.log(`[Self-Healing] Triggered reconciliation for service ${svc.name}`);
                    } catch (err) {
                        console.error(`[Self-Healing] Error removing container ${c.Id}:`, err);
                    }
                }
            }
        }
    } catch (error) {
        console.error("Error in health check loop:", error);
    }
}

async function runAutoscaler() {
    try {
        const services = await prismaClient.services.findMany();
        const containers = await docker.listContainers({ all: true });

        for (const svc of services) {
            if (!svc.autoscaling) continue;

            const hpa = svc.autoscaling as { minReplicas: number; maxReplicas: number; targetCPUUtilizationPercentage: number };
            const serviceContainers = containers.filter(c => c.Labels["service_id"] === svc.id && c.State === "running");

            if (serviceContainers.length === 0 && svc.desired_state === 0) continue;

            let totalCpu = 0;
            let count = 0;

            for (const c of serviceContainers) {
                let cpuPercent = 5.0; // default baseline

                if (svc.simulatedCpu !== null && svc.simulatedCpu !== undefined) {
                    cpuPercent = svc.simulatedCpu;
                } else {
                    try {
                        const containerInstance = docker.getContainer(c.Id);
                        const stats = (await containerInstance.stats({ stream: false })) as any;
                        const cpuDelta = stats.cpu_usage.total_usage - stats.precpu_stats.cpu_usage.total_usage;
                        const systemDelta = stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage;
                        const onlineCpus = stats.online_cpus || stats.cpu_usage.percpu_usage?.length || 1;

                        if (systemDelta > 0 && cpuDelta > 0) {
                            cpuPercent = (cpuDelta / systemDelta) * onlineCpus * 100;
                        }
                    } catch (err) {
                        // ignore or keep default
                    }
                }

                totalCpu += cpuPercent;
                count++;
            }

            const averageCpu = count > 0 ? totalCpu / count : 0;
            console.log(`[Autoscaler] Service: ${svc.name} | Replicas: ${svc.desired_state} | Average CPU: ${averageCpu.toFixed(1)}%`);

            const targetCpu = hpa.targetCPUUtilizationPercentage || 80;
            const minReplicas = hpa.minReplicas || 1;
            const maxReplicas = hpa.maxReplicas || 5;

            if (averageCpu > targetCpu && svc.desired_state < maxReplicas) {
                const newReplicas = Math.min(maxReplicas, svc.desired_state + 1);
                console.log(`[Autoscaler] CPU high (${averageCpu.toFixed(1)}% > ${targetCpu}%). Scaling UP ${svc.name}: ${svc.desired_state} -> ${newReplicas}`);

                await prismaClient.services.update({
                    where: { id: svc.id },
                    data: { desired_state: newReplicas }
                });

                await prismaClient.outbox_Service.create({
                    data: {
                        serviceId: svc.id,
                        status: "PENDING"
                    }
                });
            } else if (averageCpu < 20 && svc.desired_state > minReplicas) {
                const newReplicas = Math.max(minReplicas, svc.desired_state - 1);
                console.log(`[Autoscaler] CPU low (${averageCpu.toFixed(1)}% < 20%). Scaling DOWN ${svc.name}: ${svc.desired_state} -> ${newReplicas}`);

                await prismaClient.services.update({
                    where: { id: svc.id },
                    data: { desired_state: newReplicas }
                });

                await prismaClient.outbox_Service.create({
                    data: {
                        serviceId: svc.id,
                        status: "PENDING"
                    }
                });
            }
        }
    } catch (error) {
        console.error("Error in autoscaler loop:", error);
    }
}

// Start timers
setInterval(() => {
    watchService();
}, 5000);

setInterval(() => {
    runHealthCheckAndSelfHealing();
}, 10000);

setInterval(() => {
    runAutoscaler();
}, 15000);