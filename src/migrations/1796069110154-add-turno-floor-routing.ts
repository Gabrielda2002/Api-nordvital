import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
  TableForeignKey,
} from "typeorm";

export class AddTurnoFloorRouting1796069110154 implements MigrationInterface {
  name = "AddTurnoFloorRouting1796069110154";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.addColumn(
      "turno_sedes_config",
      new TableColumn({
        name: "is_floor_routing_enabled",
        type: "tinyint",
        default: 0,
      }),
    );
    await queryRunner.addColumn(
      "site_services",
      new TableColumn({
        name: "floor_routing_cursor",
        type: "int",
        isNullable: true,
      }),
    );
    await queryRunner.addColumn(
      "turnos",
      new TableColumn({
        name: "queue_entered_at",
        type: "datetime",
        precision: 3,
        isNullable: true,
      }),
    );
    await queryRunner.addColumn(
      "turno_tracking",
      new TableColumn({
        name: "floor_id",
        type: "int",
        isNullable: true,
      }),
    );
    await queryRunner.createForeignKey(
      "turno_tracking",
      new TableForeignKey({
        name: "fk_turno_tracking_floor",
        columnNames: ["floor_id"],
        referencedTableName: "turno_floors",
        referencedColumnNames: ["id"],
        onDelete: "RESTRICT",
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const inUse = await queryRunner.query(
      `SELECT EXISTS(SELECT 1 FROM turno_sedes_config WHERE is_floor_routing_enabled = 1)
        OR EXISTS(SELECT 1 FROM turno_tracking WHERE floor_id IS NOT NULL)
        OR EXISTS(SELECT 1 FROM turnos WHERE queue_entered_at IS NOT NULL) AS inUse`,
    );
    if (Number(inUse[0]?.inUse)) {
      throw new Error(
        "No se puede revertir el enrutamiento: hay sedes activas o datos de cola e historial",
      );
    }
    await queryRunner.dropForeignKey(
      "turno_tracking",
      "fk_turno_tracking_floor",
    );
    await queryRunner.dropColumn("turno_tracking", "floor_id");
    await queryRunner.dropColumn("turnos", "queue_entered_at");
    await queryRunner.dropColumn("site_services", "floor_routing_cursor");
    await queryRunner.dropColumn(
      "turno_sedes_config",
      "is_floor_routing_enabled",
    );
  }
}
