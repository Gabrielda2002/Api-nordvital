import { BaseEntity, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { TurnoFloor } from "./TurnoFloor";
import { TurnoSedeServicio } from "./TurnoSedeServicio";

@Entity("turno_floor_services")
export class TurnoFloorService extends BaseEntity {
  @PrimaryColumn({ name: "floor_id", type: "int" })
  floorId: number;

  @PrimaryColumn({ name: "service_id", type: "int" })
  serviceId: number;

  @Column({ name: "headquarter_id", type: "int" })
  headquarterId: number;

  @Column({ name: "opens_at", type: "time", nullable: true })
  opensAt: string | null;

  @Column({ name: "closes_at", type: "time", nullable: true })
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
