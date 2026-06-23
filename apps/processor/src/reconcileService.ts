import { docker } from "./dockerRodeService.js";
import { ensureImageService } from "./ensureImageService.js";

export async function reconcileService(svc: any) {
    console.log('Reconciling service:', svc);
    docker.ping((err, res) => console.log('Docker ping status:', err, res));
    await ensureImageService(svc.image);

    // Fetch all containers to inspect current state
    const containers = await docker.listContainers({ all: true });

    // Identify running and unhealthy/exited containers for this service
    const serviceContainers = containers.filter(c => c.Labels["service_id"] === svc.id);
    const running = serviceContainers.filter(c => c.State === "running");
    const nonRunning = serviceContainers.filter(c => c.State !== "running");

    console.log(`Service: ${svc.name} | Total: ${serviceContainers.length} | Running: ${running.length} | Dead: ${nonRunning.length}`);

    // Clean up exited/dead containers
    for (const c of nonRunning) {
        console.log(`Cleaning up dead/exited container: ${c.Id}`);
        try {
            const container = docker.getContainer(c.Id);
            // Try to stop if it's in a weird state, then remove
            try {
                await container.stop();
            } catch (e) {
                // Already stopped or cannot stop
            }
            await container.remove();
        } catch (error) {
            console.error(`Failed to remove dead container ${c.Id}:`, error);
        }
    }

    // Now recalculate running containers after cleanup (nonRunning are removed)
    // Scale down if running count exceeds desired state
    if (running.length > svc.desired_state) {
        const toRemove = running.slice(svc.desired_state);
        for (const c of toRemove) {
            console.log(`Stopping and removing excess container: ${c.Id}`);
            try {
                const container = docker.getContainer(c.Id);
                await container.stop();
                await container.remove();
            } catch (error) {
                console.error(`Failed to remove excess container ${c.Id}:`, error);
            }
        }
    }

    // Scale up if running count is less than desired state
    if (running.length < svc.desired_state) {
        const missing = svc.desired_state - running.length;

        // Build list of currently in-use public ports across the whole Docker engine to prevent conflicts
        const allContainers = await docker.listContainers({ all: true });
        const inUseHostPorts = new Set<number>();
        for (const c of allContainers) {
            if (c.Ports) {
                for (const p of c.Ports) {
                    if (p.PublicPort) {
                        inUseHostPorts.add(p.PublicPort);
                    }
                }
            }
        }

        for (let i = 0; i < missing; i++) {
            // Determine Node placement
            let targetNode = svc.nodeSelector;
            if (!targetNode) {
                const nodes = ["Node-A", "Node-B", "Node-C"];
                const nodeCounts = {
                    "Node-A": 0,
                    "Node-B": 0,
                    "Node-C": 0
                };

                // Count containers per node
                for (const c of allContainers) {
                    const nodeLabel = c.Labels["node"];
                    if (nodeLabel && (nodeLabel === "Node-A" || nodeLabel === "Node-B" || nodeLabel === "Node-C")) {
                        nodeCounts[nodeLabel]++;
                    }
                }

                // Choose least loaded node
                targetNode = nodes.reduce((minNode, node) => {
                    const currentCount = nodeCounts[node as keyof typeof nodeCounts];
                    const minCount = nodeCounts[minNode as keyof typeof nodeCounts];
                    return currentCount < minCount ? node : minNode;
                }, "Node-A");
            }

            console.log(`Scheduling container for service ${svc.name} (replica ${i}) onto ${targetNode}`);

            try {
                const container = await docker.createContainer({
                    Image: svc.image,
                    Labels: {
                        service_id: svc.id,
                        node: targetNode
                    },
                    Env: Object.entries(svc.env || {}).map(([k, v]) => `${k}=${v}`),
                    HostConfig: {
                        Binds: svc.volumes || [],
                        PortBindings: (svc.ports || []).reduce((acc: any, p: string) => {
                            const [hostPort, containerPort] = p.split(":");
                            let candidatePort = Number(hostPort);

                            // Conflict-free dynamic port search
                            while (inUseHostPorts.has(candidatePort)) {
                                candidatePort++;
                            }
                            inUseHostPorts.add(candidatePort);

                            acc[`${containerPort}/tcp`] = [{ HostPort: String(candidatePort) }];
                            return acc;
                        }, {})
                    },
                    name: `${svc.name}-${targetNode.toLowerCase()}-${Date.now()}-${i}`
                });

                await container.start();
                console.log(`✅ Started container for service ${svc.name} on node ${targetNode}`);
            } catch (error) {
                console.error(`Failed to start container for ${svc.name} on node ${targetNode}:`, error);
            }
        }
    }
}