import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from "typeorm";
import {
  IsInt,
  Min,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";
import { TurnoClassification } from "./TurnoClassification";

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

@ValidatorConstraint()
class SiteClassificationHoursConstraint implements ValidatorConstraintInterface {
  validate(closesAt: unknown, { object }: ValidationArguments): boolean {
    const { opensAt } = object as TurnoSiteClassification;
    return (
      (opensAt === null && closesAt === null) ||
      (typeof opensAt === "string" &&
        typeof closesAt === "string" &&
        TIME_PATTERN.test(opensAt) &&
        TIME_PATTERN.test(closesAt) &&
        opensAt < closesAt)
    );
  }

  defaultMessage(): string {
    return "La franja debe tener apertura y cierre válidos, con cierre posterior a la apertura, o ninguna hora";
  }
}

@Entity("turno_site_classifications")
export class TurnoSiteClassification extends BaseEntity {
  @PrimaryColumn({ name: "headquarter_id", type: "int" })
  @IsInt({ message: "El ID de sede debe ser un entero" })
  @Min(1, { message: "El ID de sede debe ser positivo" })
  headquarterId: number;

  @PrimaryColumn({ name: "classification_id", type: "int" })
  @IsInt({ message: "El ID de la clasificación debe ser un entero" })
  @Min(1, { message: "El ID de la clasificación debe ser positivo" })
  classificationId: number;

  @Column({ name: "opens_at", type: "time", nullable: true })
  opensAt: string | null;

  @Column({ name: "closes_at", type: "time", nullable: true })
  @Validate(SiteClassificationHoursConstraint)
  closesAt: string | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @ManyToOne(() => Sedes, { onDelete: "CASCADE" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter: Sedes;

  @ManyToOne(() => TurnoClassification, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "classification_id" })
  classification: TurnoClassification;
}
