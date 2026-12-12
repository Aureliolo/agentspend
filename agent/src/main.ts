// Hosted mode loads none of the Mesh libraries on this thread: the simulated chain lives in a worker.
const args = process.argv.slice(2);
const hosted = args[0] === "serve" && args.includes("--sim") && args.includes("--public");
if (hosted) await import("./public-main.js");
else await import("./cli.js");
