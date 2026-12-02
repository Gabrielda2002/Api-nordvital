import { BaseEntity, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Length } from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";
import { TurnoFloor } from "./TurnoFloor";
import { TurnoAudioStatus } from "../constants/turno-announcement-audio";

@Entity("turnos_modulos")
export class ModuloAtencion extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "headquarter_id", type: "int" })
  @IsNotEmpty({ message: "La sede es requerida" })
  @IsInt({ message: "El ID de sede debe ser un entero" })
  headquarterId: number;

  @Column({ name: "floor_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt()
  floorId?: number | null;

  @ManyToOne(() => TurnoFloor, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn([
    { name: "floor_id", referencedColumnName: "id" },
    { name: "headquarter_id", referencedColumnName: "headquarterId" },
  ])
  floor?: TurnoFloor | null;

  @Column({ name: "code", type: "varchar", length: 20 })
  @IsNotEmpty({ message: "El código del módulo es requerido" })
  @IsString()
  @Length(1, 20, { message: "El código debe tener entre 1 y 20 caracteres" })
  code: string;

  @Column({ name: "name", type: "varchar", length: 100 })
  @IsNotEmpty({ message: "El nombre del módulo es requerido" })
  @IsString()
  @Length(2, 100, { message: "El nombre debe tener entre 2 y 100 caracteres" })
  name: string;

  @Column({ name: "announcement_audio_key", type: "varchar", length: 120, nullable: true })
  announcementAudioKey: string | null;

  @Column({
    name: "announcement_audio_status",
    type: "enum",
    enum: ["READY", "PENDING", "FAILED", "MISSING"],
    default: "MISSING",
  })
  announcementAudioStatus: TurnoAudioStatus;

  @Column({ name: "is_active", type: "boolean", default: true })
  @IsOptional()
  @IsBoolean()
  isActive: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  @ManyToOne(() => Sedes, { onDelete: "CASCADE" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter: Sedes;
}
