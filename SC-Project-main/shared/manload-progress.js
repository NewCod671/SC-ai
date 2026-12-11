export const manloadProgressStages = [
  ["prepare", "Prepare the saved plan"],
  ["scope", "Read the Scope of Work and TOR"],
  ["estimate", "Estimate effort from the reference plan"],
  ["team", "Match roles to Team Profiles"],
  ["save", "Calculate and save the Manload"],
];

export async function readManloadProgress(response, onStage) {
  if (!response.body) throw new Error("The server did not return a Manload response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = lines.pop();
      if (done && pending.trim()) lines.push(pending);
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "progress") onStage(event.stage);
        if (event.type === "result") return event.data;
        if (event.type === "error") {
          const error = new Error(event.data.error);
          error.aiUsage = event.data.aiUsage;
          throw error;
        }
      }
      if (done) throw new Error("The connection closed before Manload generation was confirmed. Check the saved project before retrying.");
    }
  } finally {
    reader.releaseLock();
  }
}
