export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initDemoDb } = await import("./instrumentation-node");
    await initDemoDb();
  }
}
