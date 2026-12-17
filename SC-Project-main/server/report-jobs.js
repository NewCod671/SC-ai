import { randomUUID } from "node:crypto";

const jobs = new Map();

export function reportJob(projectId, userId, id) {
  const job = jobs.get(id);
  if (job && job.projectId === projectId && job.userId === userId) return job;
}

export function activeReport(projectId, userId) {
  for (const job of jobs.values()) {
    if (job.projectId === projectId && job.userId === userId && job.status === "running") return job.id;
  }
}

export function startReport(projectId, userId, generate) {
  const active = activeReport(projectId, userId);
  if (active) return active;
  const id = randomUUID();
  const job = { id, projectId, userId, status: "running" };
  jobs.set(id, job);
  Promise.resolve().then(generate).then(({document, warning}) => {
    Object.assign(job, { status: "done", documentId: document.id, warning });
  }).catch(error => {
    console.error("Report generation failed", id, error.name);
    job.status = "failed";
  }).finally(() => setTimeout(() => jobs.delete(id), 15 * 60_000).unref());
  return id;
}
