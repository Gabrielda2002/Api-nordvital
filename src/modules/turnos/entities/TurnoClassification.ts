import { BaseEntity, Column, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity("turno_classifications")
export class TurnoClassification extends BaseEntity {
  @PrimaryGeneratedColumn({ name: "id", type: "int" })
  id: number;

  @Column({ name: "code", type: "varchar", length: 64, unique: true })
  code: string;

  @Column({ name: "name", type: "varchar", length: 100 })
  name: string;

  @Column({ name: "is_active", type: "boolean", default: true })
  isActive: boolean;
}
