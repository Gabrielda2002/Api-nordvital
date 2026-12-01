import { BaseEntity, Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from "typeorm";
import { IsInt, Length, Min } from "class-validator";
import { Sedes } from "../../catalog/entities/sedes";

@Entity("turno_floors")
@Unique("uq_turno_floors_site_code", ["headquarterId", "code"])
@Unique("uq_turno_floors_id_site", ["id", "headquarterId"])
export class TurnoFloor extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "headquarter_id", type: "int" })
  @IsInt({ message: "El ID de sede debe ser un entero" })
  @Min(1, { message: "El ID de sede debe ser positivo" })
  headquarterId: number;

  @Column({ name: "code", type: "varchar", length: 20 })
  @Length(1, 20, { message: "El código del piso debe tener entre 1 y 20 caracteres" })
  code: string;

  @Column({ name: "name", type: "varchar", length: 100 })
  @Length(1, 100, { message: "El nombre del piso debe tener entre 1 y 100 caracteres" })
  name: string;

  @ManyToOne(() => Sedes, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter: Sedes;
}
