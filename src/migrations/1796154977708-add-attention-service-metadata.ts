import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
  TableIndex,
} from "typeorm";

const confirmationServiceCode = "CONFIRMACION_CITAS";
const confirmationServiceName = "CONFIRMACIÓN DE CITAS";

export class AddAttentionServiceMetadata1796154977708
  implements MigrationInterface
{
  name = "AddAttentionServiceMetadata1796154977708";

  async up(queryRunner: QueryRunner): Promise<void> {

    await queryRunner.addColumn(
      "attention_services",
      new TableColumn({
        name: "code",
        type: "varchar",
        length: "64",
        charset: "ascii",
        collation: "ascii_bin",
        isNullable: true,
      }),
    );
    await queryRunner.addColumn(
      "attention_services",
      new TableColumn({
        name: "ticket_prefix",
        type: "varchar",
        length: "3",
        charset: "ascii",
        collation: "ascii_bin",
        isNullable: true,
      }),
    );
    await queryRunner.createIndex(
      "attention_services",
      new TableIndex({
        name: "uq_attention_services_code",
        columnNames: ["code"],
        isUnique: true,
      }),
    );

    await queryRunner.query(
      `UPDATE attention_services
       SET code = ?
       WHERE code IS NULL AND UPPER(TRIM(name)) = ?
       ORDER BY id ASC LIMIT 1`,
      [confirmationServiceCode, confirmationServiceName],
    );
    await queryRunner.query(
      `INSERT INTO attention_services (code, name, status)
       SELECT ?, ?, 1
       WHERE NOT EXISTS (
         SELECT 1 FROM attention_services WHERE code = ?
       )`,
      [
        confirmationServiceCode,
        confirmationServiceName,
        confirmationServiceCode,
      ],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const inUse = await queryRunner.query(
      `SELECT s.id
       FROM attention_services AS s
       WHERE s.code = ?
         AND (
           EXISTS (SELECT 1 FROM site_services AS ss WHERE ss.service_id = s.id)
           OR EXISTS (SELECT 1 FROM turnos AS t WHERE t.service_id = s.id)
         )
       LIMIT 1`,
      [confirmationServiceCode],
    );
    if (inUse.length) {
      throw new Error(
        "No se puede revertir: el servicio de confirmación de citas está en uso",
      );
    }

    await queryRunner.query(
      "DELETE FROM attention_services WHERE code = ?",
      [confirmationServiceCode],
    );
    await queryRunner.dropIndex(
      "attention_services",
      "uq_attention_services_code",
    );
    await queryRunner.dropColumn("attention_services", "ticket_prefix");
    await queryRunner.dropColumn("attention_services", "code");
  }
}
