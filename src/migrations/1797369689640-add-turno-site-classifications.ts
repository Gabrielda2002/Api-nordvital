import { MigrationInterface, QueryRunner, Table } from "typeorm";

export class AddTurnoSiteClassifications1797366900000 implements MigrationInterface {
  name = "AddTurnoSiteClassifications1797366900000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: "turno_site_classifications",
        engine: "InnoDB",
        columns: [
          { name: "headquarter_id", type: "int", isPrimary: true },
          { name: "classification_id", type: "int", isPrimary: true },
          { name: "opens_at", type: "time", isNullable: true },
          { name: "closes_at", type: "time", isNullable: true },
          {
            name: "created_at",
            type: "datetime",
            default: "CURRENT_TIMESTAMP",
          },
        ],
        indices: [
          {
            name: "idx_turno_site_classifications_classification",
            columnNames: ["classification_id"],
          },
        ],
        foreignKeys: [
          {
            name: "fk_turno_site_classifications_site",
            columnNames: ["headquarter_id"],
            referencedTableName: "headquarters",
            referencedColumnNames: ["id"],
            onDelete: "CASCADE",
          },
          {
            name: "fk_turno_site_classifications_classification",
            columnNames: ["classification_id"],
            referencedTableName: "turno_classifications",
            referencedColumnNames: ["id"],
            onDelete: "RESTRICT",
          },
        ],
      }),
    );

    await queryRunner.query(`ALTER TABLE turno_site_classifications
      ADD CONSTRAINT ck_turno_site_classifications_hours CHECK (
        (opens_at IS NULL AND closes_at IS NULL) OR
        (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at >= '00:00:00'
          AND opens_at < closes_at AND closes_at <= '24:00:00')
      )`);

    await queryRunner.query(`INSERT IGNORE INTO turno_site_classifications
      (headquarter_id, classification_id, opens_at, closes_at)
      SELECT DISTINCT tsc.headquarter_id, tc.id, NULL, NULL
      FROM turno_sedes_config AS tsc
      INNER JOIN turno_classifications AS tc ON tc.is_active = 1`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable("turno_site_classifications");
  }
}
