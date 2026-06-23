"use client";

import { useState, useEffect, useRef } from "react";

interface Service {
  id: string;
  name: string;
  image: string;
  desired_state: number;
  current_state: number;
  ports: string[];
  env: Record<string, string>;
  createdAt: string;
  healthCheck?: { path?: string; port?: number; interval?: number; timeout?: number } | null;
  nodeSelector?: string | null;
  autoscaling?: { minReplicas: number; maxReplicas: number; targetCPUUtilizationPercentage: number } | null;
  simulatedCpu?: number | null;
}

interface OutboxEntry {
  id: string;
  serviceId: string;
  status: string;
  createdAt: string;
  processedAt: string | null;
}

interface DockerContainer {
  id: string;
  names: string[];
  image: string;
  state: string;
  status: string;
  labels: Record<string, string>;
  ports: Array<{ PublicPort: number; PrivatePort: number; Type: string }>;
}

interface NodeContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
}

interface SimulatedNode {
  name: string;
  status: string;
  cpu: string;
  memory: string;
  containersCount: number;
  containers: NodeContainer[];
}

export default function Home() {
  const [data, setData] = useState<{
    services: Service[];
    outbox: OutboxEntry[];
    containers: DockerContainer[];
    nodes?: SimulatedNode[];
  }>({
    services: [],
    outbox: [],
    containers: [],
    nodes: [],
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchStatus = async () => {
    try {
      const res = await fetch("http://localhost:5000/status");
      if (!res.ok) throw new Error("API server is currently unreachable.");
      const json = await res.json();
      setData(json);
      setError(null);
    } catch (err: any) {
      setError(err.message || "Failed to sync orchestrator state.");
    } finally {
      setLoading(false);
    }
  };

  const toggleCpuSimulation = async (serviceId: string, currentCpu: number | undefined | null) => {
    const targetCpu = currentCpu ? null : 85;
    try {
      const res = await fetch(`http://localhost:5000/services/${serviceId}/simulate-cpu`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cpu: targetCpu }),
      });
      if (!res.ok) throw new Error("Failed to toggle CPU simulation.");
      fetchStatus();
    } catch (err: any) {
      alert(err.message || "Error toggling CPU simulation.");
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 2000);
    return () => clearInterval(interval);
  }, []);

  const handleUpload = async (file: File) => {
    setIsUploading(true);
    setUploadMessage(null);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("http://localhost:5000/config", {
        method: "POST",
        body: formData,
      });
      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.msg || "Config validation failed.");
      }
      setUploadMessage({
        text: `Config v1 loaded successfully! Services: ${result.services.join(", ")}`,
        type: "success",
      });
      fetchStatus();
    } catch (err: any) {
      setUploadMessage({
        text: err.message || "Error uploading YAML configuration.",
        type: "error",
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleUpload(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleUpload(e.target.files[0]);
    }
  };

  const onButtonClick = () => {
    fileInputRef.current?.click();
  };

  // Compute live container counts per service
  const getRunningCount = (serviceId: string) => {
    return data.containers.filter(
      (c) => c.labels && c.labels["service_id"] === serviceId && c.state === "running"
    ).length;
  };

  // Filter containers belonging to Omernetes services
  const omernetesContainers = data.containers.filter(
    (c) => c.labels && c.labels["service_id"]
  );

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "40px 20px" }}>
      {/* Header */}
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "40px",
          borderBottom: "1px solid rgba(255, 255, 255, 0.05)",
          paddingBottom: "20px",
        }}
      >
        <div>
          <h1 className="text-gradient" style={{ fontSize: "2.5rem", fontWeight: 800, letterSpacing: "-0.05em" }}>
            Omernetes
          </h1>
          <p style={{ color: "var(--text-muted)", fontSize: "1rem" }}>
            Mini Kubernetes Event-Driven Orchestration System
          </p>
        </div>

        <div>
          {error ? (
            <span className="badge badge-danger">
              <span className="badge-dot glowing-indicator"></span>
              API Offline
            </span>
          ) : (
            <span className="badge badge-success">
              <span className="badge-dot glowing-indicator"></span>
              API Connected
            </span>
          )}
        </div>
      </header>

      {error && (
        <div
          style={{
            background: "rgba(239, 68, 68, 0.1)",
            border: "1px solid rgba(239, 68, 68, 0.2)",
            color: "#FCA5A5",
            padding: "16px",
            borderRadius: "12px",
            marginBottom: "30px",
            fontSize: "0.95rem",
          }}
        >
          <strong>Connection Error:</strong> {error}. Ensure Docker and the API service are running.
        </div>
      )}

      {/* Grid Summary Stats */}
      <div className="dashboard-grid">
        <div className="glass-card" style={{ padding: "24px" }}>
          <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", textTransform: "uppercase", fontWeight: 600 }}>
            Configured Services
          </p>
          <h3 style={{ fontSize: "2.25rem", fontWeight: 700, marginTop: "8px" }}>
            {data.services.length}
          </h3>
        </div>

        <div className="glass-card" style={{ padding: "24px" }}>
          <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", textTransform: "uppercase", fontWeight: 600 }}>
            Active Containers
          </p>
          <h3 style={{ fontSize: "2.25rem", fontWeight: 700, marginTop: "8px", color: "var(--accent)" }}>
            {omernetesContainers.filter((c) => c.state === "running").length}
          </h3>
        </div>

        <div className="glass-card" style={{ padding: "24px" }}>
          <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", textTransform: "uppercase", fontWeight: 600 }}>
            Deployment Health
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "16px" }}>
            <span
              className={`badge ${
                data.services.length > 0 &&
                data.services.every((s) => getRunningCount(s.id) === s.desired_state)
                  ? "badge-success"
                  : "badge-warning"
              }`}
            >
              <span className="badge-dot"></span>
              {data.services.length > 0 &&
              data.services.every((s) => getRunningCount(s.id) === s.desired_state)
                ? "Optimal (Reconciled)"
                : "Reconciling..."}
            </span>
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "30px", marginBottom: "40px" }}>
        {/* YAML Uploader */}
        <div className="glass-card" style={{ padding: "30px", display: "flex", flexDirection: "column", height: "100%" }}>
          <h2 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "16px" }}>
            Deploy New Configuration
          </h2>

          <div
            onDragEnter={handleDrag}
            onDragOver={handleDrag}
            onDragLeave={handleDrag}
            onDrop={handleDrop}
            style={{
              flexGrow: 1,
              border: `2px dashed ${dragActive ? "var(--primary)" : "rgba(255,255,255,0.1)"}`,
              borderRadius: "12px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "40px 20px",
              background: dragActive ? "rgba(99, 102, 241, 0.05)" : "transparent",
              transition: "all 0.2s",
              cursor: "pointer",
            }}
            onClick={onButtonClick}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              style={{ display: "none" }}
              accept=".yaml,.yml"
            />
            {/* Cloud Icon */}
            <svg
              width="48"
              height="48"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ color: "var(--primary)", marginBottom: "16px" }}
            >
              <path d="M12 13v8M12 13l-3 3M12 13l3-3M20.88 18.09A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.29" />
            </svg>
            <p style={{ fontWeight: 600, fontSize: "0.95rem", marginBottom: "4px" }}>
              Drag and drop `deployment.yaml` here
            </p>
            <p style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
              or click to browse from files
            </p>
          </div>

          {isUploading && (
            <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", marginTop: "12px" }}>
              Processing configuration...
            </p>
          )}

          {uploadMessage && (
            <div
              style={{
                marginTop: "16px",
                padding: "12px 16px",
                borderRadius: "8px",
                fontSize: "0.9rem",
                background: uploadMessage.type === "success" ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)",
                color: uploadMessage.type === "success" ? "#A7F3D0" : "#FCA5A5",
                border: uploadMessage.type === "success" ? "1px solid rgba(16, 185, 129, 0.2)" : "1px solid rgba(239, 68, 68, 0.2)",
              }}
            >
              {uploadMessage.text}
            </div>
          )}
        </div>

        {/* Services Status */}
        <div className="glass-card" style={{ padding: "30px", height: "100%" }}>
          <h2 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "20px" }}>
            Configured Services
          </h2>

          {data.services.length === 0 ? (
            <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", fontStyle: "italic" }}>
              No services deployed yet. Submit a configuration to start.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              {data.services.map((svc) => {
                const running = getRunningCount(svc.id);
                const isOptimal = running === svc.desired_state;

                return (
                  <div
                    key={svc.id}
                    style={{
                      padding: "20px",
                      background: "rgba(255, 255, 255, 0.02)",
                      border: "1px solid rgba(255, 255, 255, 0.05)",
                      borderRadius: "12px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "16px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                      <div>
                        <h4 style={{ fontWeight: 700, fontSize: "1.1rem" }}>{svc.name}</h4>
                        <p style={{ color: "var(--text-muted)", fontSize: "0.8rem", marginTop: "2px" }}>
                          {svc.image}
                        </p>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        <span style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                          {running} / {svc.desired_state} Replicas
                        </span>

                        <span className={isOptimal ? "badge badge-success" : "badge-warning"}>
                          <span className="badge-dot"></span>
                          {isOptimal ? "Healthy" : "Scaling"}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", padding: "12px", background: "rgba(255,255,255,0.01)", borderRadius: "8px", fontSize: "0.8rem", border: "1px solid rgba(255,255,255,0.02)" }}>
                      <div>
                        <span style={{ color: "var(--text-muted)", display: "block", marginBottom: "2px" }}>Health Check</span>
                        {svc.healthCheck ? (
                          <span style={{ fontWeight: 600 }}>
                            HTTP {svc.healthCheck.path} (port {svc.healthCheck.port || "default"})
                          </span>
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>None configured</span>
                        )}
                      </div>
                      <div>
                        <span style={{ color: "var(--text-muted)", display: "block", marginBottom: "2px" }}>Node Pinning</span>
                        <span style={{ fontWeight: 600 }}>{svc.nodeSelector || "Least Loaded (Auto)"}</span>
                      </div>
                      {svc.autoscaling && (
                        <div style={{ gridColumn: "span 2", marginTop: "4px", paddingTop: "4px", borderTop: "1px solid rgba(255,255,255,0.03)" }}>
                          <span style={{ color: "var(--text-muted)" }}>Autoscaler: </span>
                          <span style={{ fontWeight: 600 }}>
                            Min {svc.autoscaling.minReplicas} / Max {svc.autoscaling.maxReplicas} (Target {svc.autoscaling.targetCPUUtilizationPercentage}%)
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>CPU load:</span>
                        <span style={{ fontWeight: 600, color: svc.simulatedCpu ? "var(--danger)" : "var(--accent)", fontSize: "0.85rem" }}>
                          {svc.simulatedCpu ? `${svc.simulatedCpu}% (Simulated)` : "5.0% (Real)"}
                        </span>
                      </div>

                      <button
                        onClick={() => toggleCpuSimulation(svc.id, svc.simulatedCpu)}
                        style={{
                          background: svc.simulatedCpu ? "rgba(239, 68, 68, 0.12)" : "rgba(99, 102, 241, 0.12)",
                          border: svc.simulatedCpu ? "1px solid rgba(239, 68, 68, 0.3)" : "1px solid rgba(99, 102, 241, 0.3)",
                          color: svc.simulatedCpu ? "#FCA5A5" : "#A5B4FC",
                          padding: "6px 12px",
                          borderRadius: "8px",
                          fontSize: "0.8rem",
                          fontWeight: 600,
                          cursor: "pointer",
                          transition: "all 0.2s"
                        }}
                      >
                        {svc.simulatedCpu ? "Stop Load Simulation" : "Simulate CPU Load"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Node Topology Section */}
      {data.nodes && data.nodes.length > 0 && (
        <section className="glass-card" style={{ padding: "30px", marginBottom: "40px" }}>
          <h2 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "20px" }}>
            Cluster Node Topology & Scheduling Placement
          </h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "20px" }}>
            {data.nodes.map((node) => (
              <div
                key={node.name}
                style={{
                  background: "rgba(255, 255, 255, 0.02)",
                  border: "1px solid rgba(255, 255, 255, 0.05)",
                  borderRadius: "16px",
                  padding: "20px",
                  position: "relative",
                  overflow: "hidden"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                  <div>
                    <h3 style={{ fontSize: "1.1rem", fontWeight: 700 }}>{node.name}</h3>
                    <span style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>Scheduler Target</span>
                  </div>
                  <span className="badge badge-success">
                    <span className="badge-dot"></span>
                    {node.status}
                  </span>
                </div>

                {/* Resource Stats */}
                <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "16px" }}>
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", marginBottom: "4px" }}>
                      <span style={{ color: "var(--text-muted)" }}>CPU Utilization</span>
                      <span style={{ fontWeight: 600 }}>{node.cpu}</span>
                    </div>
                    <div style={{ height: "6px", background: "rgba(255,255,255,0.05)", borderRadius: "3px", overflow: "hidden" }}>
                      <div
                        style={{
                          height: "100%",
                          width: node.cpu,
                          background: "linear-gradient(90deg, var(--primary) 0%, var(--secondary) 100%)",
                          borderRadius: "3px",
                          transition: "width 0.5s ease-in-out"
                        }}
                      ></div>
                    </div>
                  </div>

                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", marginBottom: "4px" }}>
                      <span style={{ color: "var(--text-muted)" }}>Memory Usage</span>
                      <span style={{ fontWeight: 600 }}>{node.memory.split(" / ")[0]} / 8 GB</span>
                    </div>
                    <div style={{ height: "6px", background: "rgba(255,255,255,0.05)", borderRadius: "3px", overflow: "hidden" }}>
                      <div
                        style={{
                          height: "100%",
                          width: `${(parseFloat(node.memory.split(" / ")[0]) / 8.0) * 100}%`,
                          background: "var(--accent)",
                          borderRadius: "3px",
                          transition: "width 0.5s ease-in-out"
                        }}
                      ></div>
                    </div>
                  </div>
                </div>

                {/* Container List on Node */}
                <div>
                  <p style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-muted)", marginBottom: "8px" }}>
                    Scheduled Containers ({node.containersCount})
                  </p>
                  {node.containers.length === 0 ? (
                    <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", fontStyle: "italic" }}>No containers assigned</p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {node.containers.map((c) => (
                        <div
                          key={c.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            background: "rgba(255,255,255,0.01)",
                            padding: "6px 10px",
                            borderRadius: "8px",
                            border: "1px solid rgba(255,255,255,0.02)"
                          }}
                        >
                          <span style={{ fontSize: "0.8rem", fontWeight: 600, fontFamily: "monospace" }}>{c.name}</span>
                          <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{c.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Running Containers List */}
      <section className="glass-card" style={{ padding: "30px", marginBottom: "40px" }}>
        <h2 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "20px" }}>
          Live Orchestrated Containers
        </h2>

        {omernetesContainers.length === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", fontStyle: "italic" }}>
            No container instances active on host docker engine.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.9rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", color: "var(--text-muted)" }}>
                  <th style={{ padding: "12px 8px" }}>Name</th>
                  <th style={{ padding: "12px 8px" }}>Docker Image</th>
                  <th style={{ padding: "12px 8px" }}>Status</th>
                  <th style={{ padding: "12px 8px" }}>Port Mappings</th>
                  <th style={{ padding: "12px 8px" }}>State</th>
                </tr>
              </thead>
              <tbody>
                {omernetesContainers.map((container) => {
                  const stateClass =
                    container.state === "running"
                      ? "badge-success"
                      : container.state === "created"
                      ? "badge-warning"
                      : "badge-danger";

                  return (
                    <tr
                      key={container.id}
                      style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}
                    >
                      <td style={{ padding: "14px 8px", fontWeight: 600 }}>
                        {container.names[0]?.replace(/^\//, "")}
                      </td>
                      <td style={{ padding: "14px 8px", fontFamily: "monospace", fontSize: "0.8rem" }}>
                        {container.image}
                      </td>
                      <td style={{ padding: "14px 8px", color: "var(--text-muted)" }}>
                        {container.status}
                      </td>
                      <td style={{ padding: "14px 8px" }}>
                        {container.ports && container.ports.length > 0 ? (
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                            {container.ports.map((p, idx) => {
                              if (!p.PublicPort) return null;
                              const url = `http://localhost:${p.PublicPort}`;
                              return (
                                <a
                                  key={idx}
                                  href={url}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{
                                    color: "var(--primary)",
                                    textDecoration: "underline",
                                    fontSize: "0.85rem",
                                    fontWeight: 600,
                                  }}
                                >
                                  {p.PublicPort}:{p.PrivatePort} ↗
                                </a>
                              );
                            })}
                          </div>
                        ) : (
                          <span style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>None</span>
                        )}
                      </td>
                      <td style={{ padding: "14px 8px" }}>
                        <span className={`badge ${stateClass}`}>
                          <span className="badge-dot"></span>
                          {container.state}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Outbox Process History log */}
      <section className="glass-card" style={{ padding: "30px" }}>
        <h2 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "20px" }}>
          Transactional Outbox Log
        </h2>

        {data.outbox.length === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", fontStyle: "italic" }}>
            Outbox events log is currently empty.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.85rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", color: "var(--text-muted)" }}>
                  <th style={{ padding: "12px 8px" }}>Outbox ID</th>
                  <th style={{ padding: "12px 8px" }}>Service ID</th>
                  <th style={{ padding: "12px 8px" }}>Timestamp</th>
                  <th style={{ padding: "12px 8px" }}>Processed At</th>
                  <th style={{ padding: "12px 8px" }}>Outbox Status</th>
                </tr>
              </thead>
              <tbody>
                {data.outbox.map((entry) => {
                  const outboxStatusBadge =
                    entry.status === "DONE"
                      ? "badge-success"
                      : entry.status === "PROCESSING"
                      ? "badge-processing"
                      : "badge-warning";

                  return (
                    <tr
                      key={entry.id}
                      style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}
                    >
                      <td style={{ padding: "14px 8px", fontFamily: "monospace", fontSize: "0.75rem", color: "var(--text-muted)" }}>
                        {entry.id}
                      </td>
                      <td style={{ padding: "14px 8px", fontFamily: "monospace", fontSize: "0.75rem", color: "var(--text-muted)" }}>
                        {entry.serviceId}
                      </td>
                      <td style={{ padding: "14px 8px", color: "var(--text-muted)" }}>
                        {new Date(entry.createdAt).toLocaleTimeString()}
                      </td>
                      <td style={{ padding: "14px 8px", color: "var(--text-muted)" }}>
                        {entry.processedAt ? new Date(entry.processedAt).toLocaleTimeString() : "-"}
                      </td>
                      <td style={{ padding: "14px 8px" }}>
                        <span className={`badge ${outboxStatusBadge}`}>
                          <span className="badge-dot"></span>
                          {entry.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
