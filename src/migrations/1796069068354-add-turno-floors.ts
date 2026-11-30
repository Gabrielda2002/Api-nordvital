import { MigrationInterface, QueryRunner, Table } from "typeorm";

export class AddTurnoFloors1796069068354 implements MigrationInterface {
  name = "AddTurnoFloors1796069068354";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: "turno_floors",
        engine: "InnoDB",
        columns: [
          {
            name: "id",
            type: "int",
            isPrimary: true,
            isGenerated: true,
            generationStrategy: "increment",
          },
          { name: "headquarter_id", type: "int" },
          { name: "code", type: "varchar", length: "20", charset: "utf8mb4" },
          { name: "name", type: "varchar", length: "100", charset: "utf8mb4" },
        ],
        indices: [
          {
            name: "uq_turno_floors_site_code",
            columnNames: ["headquarter_id", "code"],
            isUnique: true,
          },
          {
            name: "uq_turno_floors_id_site",
            columnNames: ["id", "headquarter_id"],
            isUnique: true,
          },
        ],
        foreignKeys: [
          {
            name: "fk_turno_floors_site",
            columnNames: ["headquarter_id"],
            referencedTableName: "headquarters",
            referencedColumnNames: ["id"],
            onDelete: "RESTRICT",
          },
        ],
      }),
    );
    await queryRunner.createTable(
      new Table({
        name: "turno_floor_services",
        engine: "InnoDB",
        columns: [
          { name: "floor_id", type: "int", isPrimary: true },
          { name: "service_id", type: "int", isPrimary: true },
          { name: "headquarter_id", type: "int" },
          { name: "opens_at", type: "time", isNullable: true },
          { name: "closes_at", type: "time", isNullable: true },
        ],
        foreignKeys: [
          {
            name: "fk_turno_floor_services_floor",
            columnNames: ["floor_id", "headquarter_id"],
            referencedTableName: "turno_floors",
            referencedColumnNames: ["id", "headquarter_id"],
            onDelete: "CASCADE",
          },
          {
            name: "fk_turno_floor_services_site_service",
            columnNames: ["headquarter_id", "service_id"],
            referencedTableName: "site_services",
            referencedColumnNames: ["headquarter_id", "service_id"],
            onDelete: "CASCADE",
          },
        ],
      }),
    );
    
    await queryRunner.query(`ALTER TABLE turno_floor_services
      ADD CONSTRAINT ck_turno_floor_services_hours CHECK (
        (opens_at IS NULL AND closes_at IS NULL) OR
        (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at >= '00:00:00'
          AND opens_at < closes_at AND closes_at <= '24:00:00')
      )`);
      
    for (const table of ["turnos_modulos", "turnos"]) {
      await queryRunner.query(`ALTER TABLE ${table}
        ADD COLUMN floor_id INT NULL,
        ADD CONSTRAINT fk_${table}_floor FOREIGN KEY (floor_id, headquarter_id)
          REFERENCES turno_floors(id, headquarter_id) ON DELETE RESTRICT`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const configuredFloors = await queryRunner.query(
      "SELECT id FROM turno_floors LIMIT 1",
    );
    if (configuredFloors.length) {
      throw new Error(
        "No se pueden retirar los pisos mientras exista configuración o datos asociados",
      );
    }
    for (const table of ["turnos", "turnos_modulos"]) {
      await queryRunner.query(`ALTER TABLE ${table}
        DROP FOREIGN KEY fk_${table}_floor, DROP COLUMN floor_id`);
    }
    await queryRunner.dropTable("turno_floor_services");
    await queryRunner.dropTable("turno_floors");
  }
}
