import { BaseEntity, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { IsDate, IsInt, IsNotEmpty, IsOptional, IsString, Length } from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";
import { Usuarios } from "../../auth/entities/usuarios";
import { TurnoAtrilRequest } from "./TurnoAtrilRequest";

/** Vinculación de un atril con una sede. Una fila por sede. */
@Entity("turno_atril_links")
export class TurnoAtrilLink extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "headquarter_id", type: "int", unique: true })
  @IsNotEmpty({ message: "La sede es requerida" })
  @IsInt({ message: "El ID de sede debe ser un entero" })
  headquarterId: number;

  @Column({ name: "request_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt({ message: "El ID de la solicitud debe ser un entero" })
  requestId?: number | null;

  @Column({ name: "device_token_hash", type: "char", length: 64, nullable: true })
  @IsOptional()
  @IsString()
  @Length(64, 64, { message: "El hash de la credencial debe tener 64 caracteres" })
  deviceTokenHash?: string | null;

  @Column({ name: "ip_address", type: "varchar", length: 45 })
  @IsNotEmpty({ message: "La dirección IP es requerida" })
  @IsString()
  @Length(3, 45, { message: "La dirección IP no es válida" })
  ipAddress: string;

  @Column({ name: "linked_at", type: "datetime", nullable: true })
  @IsOptional()
  @IsDate({ message: "La fecha de vinculación debe ser una fecha válida" })
  linkedAt?: Date | null;

  @Column({ name: "revoked_at", type: "datetime", nullable: true })
  @IsOptional()
  @IsDate({ message: "La fecha de revocación debe ser una fecha válida" })
  revokedAt?: Date | null;

  @Column({ name: "approved_by_user_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt({ message: "El ID del usuario que aprobó debe ser un entero" })
  approvedByUserId?: number | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  @ManyToOne(() => Sedes, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter: Sedes;

  @ManyToOne(() => TurnoAtrilRequest, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "request_id" })
  request?: TurnoAtrilRequest | null;

  @ManyToOne(() => Usuarios, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "approved_by_user_id" })
  approvedByUser?: Usuarios | null;
}
