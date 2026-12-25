import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use((_req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' https://sdk.minepi.com; connect-src 'self' https://socialchain.app https://sdk.minepi.com; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com; base-uri 'self'; form-action 'self'",
  );
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);
app.use("/", router);

app.use((err: unknown, req: { path?: string; originalUrl?: string }, res: { status: (code: number) => { json: (body: unknown) => void } }, next: (err?: unknown) => void) => {
  const uriError = err instanceof URIError || (typeof err === "object" && err !== null && (err as { status?: number }).status === 400 && String(err).includes("Failed to decode"));
  const path = req.originalUrl || req.path || "";
  if (uriError && path.includes("/admin/features/")) {
    res.status(400).json({ error: "INVALID_FLAG_KEY" });
    return;
  }
  next(err);
});

export default app;
