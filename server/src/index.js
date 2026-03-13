import { env } from "./config/env.js"; // MUST be first import that depends on env
import express from "express";
import cors from "cors";
import healthRoutes from "./routes/health.routes.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";

const app = express();

app.use(cors());
app.use(express.json());

app.use(healthRoutes);

app.use(errorMiddleware);

app.listen(env.PORT, () => console.log(`Server running on port ${env.PORT}`));