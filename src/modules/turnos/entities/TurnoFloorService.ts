import { BaseEntity, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { IsInt, Min, Validate, ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface } from "class-validator";
import { TurnoFloor } from "./TurnoFloor";
import { TurnoSedeServicio } from "./TurnoSedeServicio";

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

@ValidatorConstraint()
class FloorServiceHoursConstraint implements ValidatorConstraintInterface {
  validate(closesAt: unknown, { object }: ValidationArguments): boolean {
    const { opensAt } = object as TurnoFloorService;
    return (opensAt === null && closesAt === null) ||
      (typeof opensAt === "string" && typeof closesAt === "string" &&
        TIME_PATTERN.test(opensAt) && TIME_PATTERN.test(closesAt) && opensAt < closesAt);
  }

  defaultMessage(): string {
    return "La franja debe tener apertura y cierre válidos, con cierre posterior a la apertura, o ninguna hora";
  }
}

@Entity("turno_floor_services")
export class TurnoFloorService extends BaseEntity {
  @PrimaryColumn({ name: "floor_id", type: "int" })
  @IsInt({ message: "El ID del piso debe ser un entero" })
  @Min(1, { message: "El ID del piso debe ser positivo" })
  floorId: number;

  @PrimaryColumn({ name: "service_id", type: "int" })
  @IsInt({ message: "El ID del servicio debe ser un entero" })
  @Min(1, { message: "El ID del servicio debe ser positivo" })
  serviceId: number;

  @Column({ name: "headquarter_id", type: "int" })
  @IsInt({ message: "El ID de sede debe ser un entero" })
  @Min(1, { message: "El ID de sede debe ser positivo" })
  headquarterId: number;

  @Column({ name: "opens_at", type: "time", nullable: true })
  opensAt: string | null;

  @Column({ name: "closes_at", type: "time", nullable: true })
  @Validate(FloorServiceHoursConstraint)
  closesAt: string | null;

  @ManyToOne(() => TurnoFloor, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "floor_id", referencedColumnName: "id" },
    { name: "headquarter_id", referencedColumnName: "headquarterId" },
  ])
  floor: TurnoFloor;

  @ManyToOne(() => TurnoSedeServicio, { onDelete: "CASCADE" })
  @JoinColumn([
    { name: "headquarter_id", referencedColumnName: "headquarterId" },
    { name: "service_id", referencedColumnName: "serviceId" },
  ])
  siteService: TurnoSedeServicio;
}
