import "dotenv/config";
import express, { type Request, type Response } from "express";
import bodyParser from "body-parser";
import cors from "cors";
import multer from "multer"
import yaml from "js-yaml";
import Docker from "dockerode";
import { prismaClient } from "@repo/db";
import { deploymentSchema } from "@repo/common"

const isWindows = process.platform === "win32";
const docker = new Docker(
  isWindows
    ? { socketPath: "//./pipe/docker_engine" }
    : { socketPath: "/var/run/docker.sock" }
);

const PORT = 5000;

const app = express();

app.use(bodyParser.json());
app.use(cors());

const upload = multer();

app.post('/config',upload.single('file'),async(req:Request,res:Response)=>{
    try{
        const file = req.file;
        const data : any = req.file?.buffer.toString();
        const userID = "1fbf31ca-4fa9-45d5-a71a-0efa3542d116";
        
        console.log("Data: ",data);

        const yamlData = yaml.load(data);

        const parsedResult = deploymentSchema.safeParse(yamlData);

        if(!parsedResult.success){
            res.status(400).json({msg : "Invalid Schema of yaml file."});
            return;
        };
        const versionName = parsedResult.data.version;
        const checkConfigExists = await prismaClient.config.findFirst({
            where : {version : versionName,userId : userID}
        });
        
        if(!checkConfigExists){
            const createConfig = await prismaClient.config.create({
                data : {
                    version : versionName,
                    userId : userID
                }
            });        
        }
        
        // const configs = await prismaClient.config.findMany({
        //     where : {
        //         version : versionName
        //     },
        //     select:{
        //         id : true
        //     }
        // });

        const configs = await prismaClient.config.findFirst({
            where : {
                version : versionName,
                userId : userID
            }
        });

        const configId : any  = configs?.id ;

        console.log("Version Name : ",versionName);
        await prismaClient.$transaction(async (tx)=>{
            for(const [name,svc] of Object.entries(parsedResult.data.services)){

               const initService = await tx.services.upsert({
                where :{
                    name_configId : {
                        name : name,
                        configId : configId
                    },
                },
                
                update : {
                    name : name,
                    image : svc.image,
                    desired_state : Number(svc.replicas),
                    current_state : 0,
                    env : svc.env || {},
                    ports : svc.ports || [],
                    volumes : svc.volumes || [],
                    healthCheck: (svc as any).healthCheck || null,
                    nodeSelector: (svc as any).nodeSelector || null,
                    autoscaling: (svc as any).autoscaling || null,
                    userId : userID

                },
                create : {
                    name : name,
                    image : svc.image,
                    desired_state : Number(svc.replicas),
                    current_state : 0,
                    env : svc.env || {},
                    ports : svc.ports || [],
                    volumes : svc.volumes || [],
                    healthCheck: (svc as any).healthCheck || null,
                    nodeSelector: (svc as any).nodeSelector || null,
                    autoscaling: (svc as any).autoscaling || null,
                    configId : configId,
                    userId : userID
                }
            });

            const outboxService = await tx.outbox_Service.create({
                data : {
                    serviceId : initService.id,

                }
            });

            console.log("********************************************************")
            console.log(name);
            console.log(svc.image);
            console.log(svc.replicas);
            console.log(svc.ports);
            console.log(svc.env);
            console.log("********************************************************")
        }

        })
        
        res.status(200).json({msg : "Your Config Validated Successfully!.",version : versionName, services: Object.keys(parsedResult.data.services)});
        return;
    }catch(error){
        res.status(400).json({msg : error});
        return;
    }
});

app.post('/services/:id/simulate-cpu', async (req: Request, res: Response) => {
    try {
        const { id } = req.params;
        const { cpu } = req.body; // number (e.g. 85) or null
        const updated = await prismaClient.services.update({
            where: { id: id as string },
            data: { simulatedCpu: cpu }
        });
        res.status(200).json({ msg: "CPU simulation updated successfully.", service: updated });
    } catch (err: any) {
        res.status(500).json({ msg: err.message || err });
    }
});

app.get('/status', async (req: Request, res: Response) => {
    try {
        const services = await prismaClient.services.findMany({
            orderBy: { createdAt: 'desc' }
        });

        const outbox = await prismaClient.outbox_Service.findMany({
            orderBy: { createdAt: 'desc' },
            take: 20
        });

        let containers: any[] = [];
        try {
            containers = await docker.listContainers({ all: true });
        } catch (dockerErr) {
            console.error("Failed to fetch Docker containers:", dockerErr);
        }

        // Calculate Node Topology Data
        const nodesList = ["Node-A", "Node-B", "Node-C"];
        const nodesData = nodesList.map(nodeName => {
            const nodeContainers = containers.filter(c => c.Labels["node"] === nodeName);
            
            let activeCpu = 0;
            let activeMem = 0;
            
            for (const c of nodeContainers) {
                const matchingSvc = services.find(s => s.id === c.Labels["service_id"]);
                let cpuVal = 3.0; // baseline
                if (matchingSvc) {
                    if (matchingSvc.simulatedCpu !== null && matchingSvc.simulatedCpu !== undefined) {
                        cpuVal = matchingSvc.simulatedCpu;
                    }
                }
                activeCpu += cpuVal;
                activeMem += 256; // simulated 256MB per container
            }
            
            const baseCpu = 2.4;
            const baseMem = 1024; // 1GB baseline node memory
            
            const nodeCpuPercent = Math.min(99, Math.round(activeCpu + baseCpu));
            const nodeMemMB = activeMem + baseMem;
            const nodeMemGB = (nodeMemMB / 1024).toFixed(1);
            
            return {
                name: nodeName,
                status: "Active",
                cpu: `${nodeCpuPercent}%`,
                memory: `${nodeMemGB} GB / 8.0 GB`,
                containersCount: nodeContainers.length,
                containers: nodeContainers.map(c => ({
                    id: c.Id.substring(0, 12),
                    name: c.Names[0]?.replace(/^\//, ""),
                    image: c.Image,
                    state: c.State,
                    status: c.Status
                }))
            };
        });

        res.status(200).json({
            services,
            outbox,
            nodes: nodesData,
            containers: containers.map(c => ({
                id: c.Id,
                names: c.Names,
                image: c.Image,
                state: c.State,
                status: c.Status,
                labels: c.Labels,
                ports: c.Ports
            }))
        });
    } catch (error: any) {
        res.status(500).json({ msg: error.message || error });
    }
});

async function startServer() {
    try {
        const userID = "1fbf31ca-4fa9-45d5-a71a-0efa3542d116";
        await prismaClient.user.upsert({
            where: { id: userID },
            update: {},
            create: {
                id: userID,
                name: "Default User",
                email: "default@omernetes.local",
                password: "password123"
            }
        });
        console.log("Verified/Created seed user.");
    } catch (e) {
        console.error("Error creating seed user:", e);
    }
    app.listen(PORT,()=>{console.log(` Api Server Started! : ${PORT}`)});
}

startServer();

