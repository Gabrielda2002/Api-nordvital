import { BaseEntity, Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from "typeorm";
import { Sedes } from "../../catalog/entities/sedes";

@Entity("turno_floors")
@Unique("uq_turno_floors_site_code", ["headquarterId", "code"])
@Unique("uq_turno_floors_id_site", ["id", "headquarterId"])
export class TurnoFloor extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "headquarter_id", type: "int" })
  headquarterId: number;

  @Column({ name: "code", type: "varchar", length: 20 })
  code: string;

  @Column({ name: "name", type: "varchar", length: 100 })
  name: string;

  @ManyToOne(() => Sedes, { onDelete: "RESTRICT" })
  @JoinColumn({ name: "headquarter_id" })
  headquarter: Sedes;
}
