import { env } from "./config/env.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

import healthRoutes from "./routes/health.routes.js";
import circulationRoutes from "./routes/circulation.routes.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";
import reservationRoutes from "./routes/reservation.routes.js";

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(morgan("dev"));

app.use(healthRoutes);
app.use(circulationRoutes);
app.use(reservationRoutes);

app.use(errorMiddleware);

app.listen(env.PORT, () => console.log(`Server running on port ${env.PORT}`));