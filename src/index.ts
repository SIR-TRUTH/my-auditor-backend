import "dotenv/config";

import express from "express";
import cors from "cors";

import authRoutes from "./routes/authRoutes";
import businessRoutes from "./routes/businessRoutes";
import auditRoutes from "./routes/auditRoutes";
import ingestRoutes from "./routes/ingestRoutes";
import inventoryRoutes from "./routes/inventoryRoutes";

const app = express();

const PORT = Number(process.env.PORT) || 8080;

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

app.use("/api/auth", authRoutes);
app.use("/api/businesses", businessRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/ingest", ingestRoutes);
app.use("/api/inventory", inventoryRoutes);

app.get("/api/health", (_req, res) => {
  res.status(200).json({
    status: "OK",
    message: "MY-AUDITOR Backend Running",
    port: PORT,
  });
});

export default app;

if (!process.env.VERCEL) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `MY-AUDITOR backend listening on http://0.0.0.0:${PORT}`
    );
  });
}