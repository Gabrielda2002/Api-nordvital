import { BaseEntity, Column, Entity, PrimaryGeneratedColumn } from "typeorm";
import { IsBoolean, IsString, Length, Matches } from "class-validator";

@Entity("turno_classifications")
export class TurnoClassification extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "code", type: "varchar", length: 64, unique: true })
  @Matches(/^[A-Z0-9_]{2,64}$/, { message: "El código debe tener entre 2 y 64 caracteres y solo puede contener letras, números y guion bajo" })
  code: string;

  @Column({ name: "name", type: "varchar", length: 100 })
  @IsString({ message: "El nombre de la clasificación debe ser un texto" })
  @Length(1, 100, { message: "El nombre de la clasificación debe tener entre 1 y 100 caracteres" })
  name: string;

  @Column({ name: "is_active", type: "boolean", default: true })
  @IsBoolean({ message: "El estado de la clasificación no es válido" })
  isActive: boolean;
}
