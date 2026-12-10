import { BaseEntity, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, OneToMany, OneToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { IsDate, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Length, Matches } from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { Pacientes } from "../../patients/entities/pacientes";
import { ModuloAtencion } from "./ModuloAtencion";
import { Usuarios } from "../../auth/entities/usuarios";
import { TurnoTracking } from "./TurnoTracking";
import { TurnoEncuesta } from "./TurnoEncuesta";
import { TurnoClassification } from "./TurnoClassification";
import { TurnoFloor } from "./TurnoFloor";

export enum TurnoPriority {
  GENERAL = "GENERAL",
  PRIORITARIO = "PRIORITARIO",
}

export enum TurnoStatus {
  PENDIENTE = "PENDIENTE",
  LLAMADO = "LLAMADO",
  EN_ATENCION = "EN_ATENCION",
  FINALIZADO = "FINALIZADO",
  NO_ASISTIO = "NO_ASISTIO",
  CANCELADO = "CANCELADO",
  TRANSFERIDO = "TRANSFERIDO",
}

/** Canal por el que se emitió el turno. */
export enum TurnoIssueChannel {
  PUBLIC = "PUBLIC",
  ATRILE = "ATRILE",
}

@Entity("turnos")
export class Turno extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "headquarter_id", type: "int" })
  @IsNotEmpty({ message: "La sede es requerida" })
  @IsInt({ message: "El ID de sede debe ser un entero" })
  headquarterId: number;

  @Column({ name: "service_id", type: "int" })
  @IsNotEmpty({ message: "El servicio es requerido" })
  @IsInt({ message: "El ID de servicio debe ser un entero" })
  serviceId: number;

  @Column({ name: "patient_id", type: "int" })
  @IsNotEmpty({ message: "El paciente es requerido" })
  @IsInt({ message: "El ID de paciente debe ser un entero" })
  patientId: number;

  @Column({ name: "ticket_token", type: "varchar", length: 64, unique: true })
  @IsNotEmpty()
  @IsString()
  ticketToken: string;

  @Column({ name: "ticket_code", type: "varchar", length: 20 })
  @IsNotEmpty({ message: "El código del turno es requerido" })
  @IsString({ message: "El código del turno debe ser una cadena de texto" })
  @Length(2, 20, { message: "El código del turno debe tener entre 2 y 20 caracteres" })
  @Matches(/^[A-Z]{1,4}-\d{3,}$/, {
    message: "El código del turno debe tener un prefijo de 1 a 4 letras seguido de un guion y al menos 3 dígitos",
  })
  ticketCode: string;

  @Column({ name: "daily_number", type: "int" })
  @IsNotEmpty()
  @IsInt()
  dailyNumber: number;

  @Column({
    name: "priority",
    type: "enum",
    enum: TurnoPriority,
    default: TurnoPriority.GENERAL,
  })
  @IsEnum(TurnoPriority)
  priority: TurnoPriority;

  @Column({ name: "classification_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt()
  classificationId?: number | null;

  @ManyToOne(() => TurnoClassification, { nullable: true, onDelete: "RESTRICT" })
  @JoinColumn({ name: "classification_id" })
  classification?: TurnoClassification | null;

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

  @Column({ name: "queue_entered_at", type: "datetime", precision: 3, nullable: true })
  queueEnteredAt?: Date | null;

  @Column({
    name: "status",
    type: "enum",
    enum: TurnoStatus,
    default: TurnoStatus.PENDIENTE,
  })
  @IsEnum(TurnoStatus)
  status: TurnoStatus;

  @Column({ name: "current_modulo_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt()
  currentModuloId?: number | null;

  @Column({ name: "current_user_id", type: "int", nullable: true })
  @IsOptional()
  @IsInt()
  currentUserId?: number | null;

  @Column({ name: "call_count", type: "int", default: 0 })
  @IsOptional()
  @IsInt()
  callCount: number;

  @Column({ name: "issue_channel", type: "enum", enum: TurnoIssueChannel, default: TurnoIssueChannel.PUBLIC })
  @IsOptional()
  @IsEnum(TurnoIssueChannel, { message: "El canal de emisión no es válido" })
  issueChannel: TurnoIssueChannel;

  @Column({ name: "called_at", type: "timestamp", nullable: true })
  @IsOptional()
  @IsDate()
  calledAt?: Date | null;

  @Column({ name: "started_at", type: "timestamp", nullable: true })
  @IsOptional()
  @IsDate()
  startedAt?: Date | null;

  @Column({ name: "finished_at", type: "timestamp", nullable: true })
  @IsOptional()
  @IsDate()
  finishedAt?: Date | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;

  @ManyToOne(() => Sedes, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter: Sedes;

  @ManyToOne(() => ServicioAtencion, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "service_id" })
  service: ServicioAtencion;

  @ManyToOne(() => Pacientes, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "patient_id" })
  patient: Pacientes;

  @ManyToOne(() => ModuloAtencion, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "current_modulo_id" })
  currentModulo?: ModuloAtencion | null;

  @ManyToOne(() => Usuarios, { nullable: true, onDelete: "SET NULL" })
  @JoinColumn({ name: "current_user_id" })
  currentUser?: Usuarios | null;

  @OneToMany(() => TurnoTracking, (tracking) => tracking.turno)
  tracking: TurnoTracking[];

  @OneToOne(() => TurnoEncuesta, (encuesta) => encuesta.turno)
  encuesta?: TurnoEncuesta;
}

