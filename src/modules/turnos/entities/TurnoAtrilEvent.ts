import { BaseEntity, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { IsDate, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Length } from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";
import { Usuarios } from "../../auth/entities/usuarios";

export enum TurnoAtrilEventType {
  REQUESTED = "ATRIL_REQUESTED",
  APPROVED = "ATRIL_APPROVED",
  UNLINKED = "ATRIL_UNLINKED",
}

/** Auditoría de la vinculación de atriles. */
@Entity("turno_atril_events")
export class TurnoAtrilEvent extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "headquarter_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt({ message: "El ID de sede debe ser un entero" })
  headquarterId?: number | null;

  @Column({ name: "event_type", type: "enum", enum: TurnoAtrilEventType })
  @IsNotEmpty({ message: "El tipo de evento es requerido" })
  @IsEnum(TurnoAtrilEventType, { message: "El tipo de evento no es válido" })
  eventType: TurnoAtrilEventType;

  @Column({ name: "user_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt({ message: "El ID del usuario debe ser un entero" })
  userId?: number | null;

  @Column({ name: "ip_address", type: "varchar", length: 45, nullable: true })
  @IsOptional()
  @IsString()
  @Length(3, 45, { message: "La dirección IP no es válida" })
  ipAddress?: string | null;

  @Column({ name: "detail", type: "varchar", length: 255, nullable: true })
  @IsOptional()
  @IsString()
  @Length(1, 255, { message: "El detalle no puede superar 255 caracteres" })
  detail?: string | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @ManyToOne(() => Sedes, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter?: Sedes | null;

  @ManyToOne(() => Usuarios, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "user_id" })
  user?: Usuarios | null;
}
