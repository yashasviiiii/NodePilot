import { z } from "zod";

// Schema for a single service
const serviceSchema = z.object({
  image: z.string(),
  ports: z.array(z.string().regex(/^\d+:\d+$/)).optional(),
  replicas: z.number().int().min(1).optional(),
  env: z.record(z.string(), z.string()).optional(),  // ✅ key: string, value: string
  volumes: z.array(z.string()).optional(),
  nodeSelector: z.string().optional(),
  healthCheck: z.object({
    path: z.string().default("/"),
    port: z.number().int().min(1).max(65535).optional(),
    interval: z.number().int().min(1).default(10),
    timeout: z.number().int().min(1).default(5),
  }).optional(),
  autoscaling: z.object({
    minReplicas: z.number().int().min(1),
    maxReplicas: z.number().int().min(1),
    targetCPUUtilizationPercentage: z.number().int().min(1).max(100).default(80),
  }).optional(),
});

// Schema for all services
export const servicesSchema = z.record(z.string(), serviceSchema); // ✅ key: service name, value: service schema

// Top-level schema
export const deploymentSchema = z.object({
  version: z.enum(["v1"]),
  services: servicesSchema,
});

