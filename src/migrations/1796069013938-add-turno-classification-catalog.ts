import { MigrationInterface, QueryRunner, Table, TableColumn } from "typeorm";

const legacyCodes = [
  "ASIGNACION_CITAS",
  "CONFIRMACION_CITAS",
  "TRAMITES_ADMINISTRATIVOS",
];
const placeholders = legacyCodes.map(() => "?").join(", ");

export class AddTurnoClassificationCatalog1796069013938 implements MigrationInterface {
  name = "AddTurnoClassificationCatalog1796069013938";

  async up(queryRunner: QueryRunner): Promise<void> {
    
    const unmatched = await queryRunner.query(
      `SELECT id FROM turnos WHERE classification IS NOT NULL
        AND classification NOT IN (${placeholders}) LIMIT 1`,
      legacyCodes,
    );
    if (unmatched.length) {
      throw new Error("Hay clasificaciones históricas que no se pueden migrar");
    }

    await queryRunner.createTable(
      new Table({
        name: "turno_classifications",
        engine: "InnoDB",
        columns: [
          {
            name: "id",
            type: "int",
            isPrimary: true,
            isGenerated: true,
            generationStrategy: "increment",
          },
          {
            name: "code",
            type: "varchar",
            length: "64",
            charset: "ascii",
            collation: "ascii_bin",
          },
          { name: "name", type: "varchar", length: "100", charset: "utf8mb4" },
          { name: "is_active", type: "tinyint", default: 1 },
        ],
        indices: [
          {
            name: "uq_turno_classification_code",
            columnNames: ["code"],
            isUnique: true,
          },
        ],
      }),
    );

    await queryRunner.query(
      `INSERT INTO turno_classifications (code, name) VALUES
      (?, ?), (?, ?), (?, ?), (?, ?), (?, ?)`,
      [
        legacyCodes[0],
        "Asignación de citas",
        legacyCodes[1],
        "Confirmación de citas",
        legacyCodes[2],
        "Trámites administrativos",
        "AUTORIZACIONES",
        "Autorizaciones",
        "CITA_NO_PROGRAMADA",
        "Cita no programada",
      ],
    );

    await queryRunner.query(`ALTER TABLE turnos
      ADD COLUMN classification_id INT NULL,
      ADD CONSTRAINT fk_turnos_classification FOREIGN KEY (classification_id)
        REFERENCES turno_classifications(id) ON DELETE RESTRICT`);

    await queryRunner.query(`UPDATE turnos AS t
      INNER JOIN turno_classifications AS c ON c.code = CAST(t.classification AS CHAR CHARACTER SET ascii)
      SET t.classification_id = c.id WHERE t.classification IS NOT NULL`);

    const missing = await queryRunner.query(
      "SELECT id FROM turnos WHERE classification IS NOT NULL AND classification_id IS NULL LIMIT 1",
    );

    if (missing.length)
      throw new Error(
        "No se completó la migración de las clasificaciones históricas",
      );
    await queryRunner.dropColumn("turnos", "classification");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const incompatible = await queryRunner.query(
      `SELECT t.id FROM turnos AS t JOIN turno_classifications AS c ON c.id = t.classification_id
        WHERE c.code NOT IN (${placeholders}) LIMIT 1`,
      legacyCodes,
    );
    if (incompatible.length) {
      throw new Error(
        "No se puede restaurar el enum: hay turnos con clasificaciones nuevas",
      );
    }
    await queryRunner.addColumn(
      "turnos",
      new TableColumn({
        name: "classification",
        type: "enum",
        enum: legacyCodes,
        isNullable: true,
      }),
    );
    await queryRunner.query(`UPDATE turnos AS t
      INNER JOIN turno_classifications AS c ON c.id = t.classification_id
      SET t.classification = c.code`);
    await queryRunner.query(`ALTER TABLE turnos
      DROP FOREIGN KEY fk_turnos_classification, DROP COLUMN classification_id`);
    await queryRunner.dropTable("turno_classifications");
  }
}
