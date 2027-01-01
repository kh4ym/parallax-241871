import { DataSource } from "typeorm";
import { Decision, ModelRow, Revoked, ScoreRow, Show } from "./entities";
import {
  Baseline1700000000000,
  Evidence1700000000001,
  Protection1700000000002,
} from "./migrations";

export const networked = !!process.env.DATABASE_URL;
const entities = [Show, Decision, ScoreRow, ModelRow, Revoked];
export const db = new DataSource(
  networked
    ? {
        type: "postgres",
        url: process.env.DATABASE_URL,
        entities,
        migrations: [
          Baseline1700000000000,
          Evidence1700000000001,
          Protection1700000000002,
        ],
        extra: {
          max: Number(process.env.DB_POOL || 12),
          connectionTimeoutMillis: 3000,
          query_timeout: 15000,
        },
      }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "parallax.sqlite",
        autoSave: true,
        entities,
        synchronize: true,
      },
);
