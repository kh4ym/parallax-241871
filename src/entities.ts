import {
  Column,
  Entity,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { Model, Score, Edit } from "./stage";
import type { Command, State } from "./show";

@Entity("score")
export class ScoreRow {
  @PrimaryColumn() id!: string;
  @Column("simple-json") body!: Score;
  @Column({ type: "varchar", nullable: true }) parent!: string | null;
  @Column("simple-json", { nullable: true }) edits!: Edit[] | null;
  @Column() at!: string;
}
@Entity("model")
export class ModelRow {
  @PrimaryColumn() id!: string;
  @Column("simple-json") body!: Model;
}
@Entity("show")
export class Show {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
  @Column({ name: "score_id" }) scoreId!: string;
  @Column({ name: "model_id" }) modelId!: string;
  @Column({ type: "varchar", nullable: true }) parent!: string | null;
}
@Entity("decision")
@Index(["show", "version"], { unique: true })
@Index(["show", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() show!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column("simple-json", { nullable: true }) response!: unknown;
  @Column({ name: "score_id" }) scoreId!: string;
  @Column({ name: "model_id" }) modelId!: string;
  @Column({ name: "request_id", type: "varchar", nullable: true }) requestId!:
    string | null;
  @Column() at!: string;
}
@Entity("revoked")
export class Revoked {
  @PrimaryColumn() jti!: string;
  @Column({ type: "integer" }) expires!: number;
}
