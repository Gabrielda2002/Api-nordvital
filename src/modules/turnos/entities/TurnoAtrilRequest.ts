import { BaseEntity, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { IsDate, IsInt, IsNotEmpty, IsOptional, IsString, Length } from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";
import { Usuarios } from "../../auth/entities/usuarios";

/** Solicitud de vinculación de un atril. Solo se guarda el hash del código. */
@Entity("turno_atril_requests")
export class TurnoAtrilRequest extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "code_hash", type: "char", length: 64, unique: true })
  @IsNotEmpty({ message: "El hash del código es requerido" })
  @IsString()
  @Length(64, 64, { message: "El hash del código debe tener 64 caracteres" })
  codeHash: string;

  @Column({ name: "ip_address", type: "varchar", length: 45 })
  @IsNotEmpty({ message: "La dirección IP es requerida" })
  @IsString()
  @Length(3, 45, { message: "La dirección IP no es válida" })
  ipAddress: string;

  @Column({ name: "requested_at", type: "datetime" })
  @IsDate({ message: "La fecha de solicitud debe ser una fecha válida" })
  requestedAt: Date;

  @Column({ name: "expires_at", type: "datetime" })
  @IsDate({ message: "La fecha de expiración debe ser una fecha válida" })
  expiresAt: Date;

  @Column({ name: "approved_at", type: "datetime", nullable: true })
  @IsOptional()
  @IsDate({ message: "La fecha de aprobación debe ser una fecha válida" })
  approvedAt?: Date | null;

  @Column({ name: "approved_by_user_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt({ message: "El ID del usuario que aprobó debe ser un entero" })
  approvedByUserId?: number | null;

  @Column({ name: "headquarter_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt({ message: "El ID de sede debe ser un entero" })
  headquarterId?: number | null;

  @Column({ name: "device_token_hash", type: "char", length: 64, nullable: true })
  @IsOptional()
  @IsString()
  @Length(64, 64, { message: "El hash de la credencial debe tener 64 caracteres" })
  deviceTokenHash?: string | null;

  @ManyToOne(() => Sedes, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter?: Sedes | null;

  @ManyToOne(() => Usuarios, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "approved_by_user_id" })
  approvedByUser?: Usuarios | null;
}
