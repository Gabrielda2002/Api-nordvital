import { MigrationInterface, QueryRunner, Table } from "typeorm";

export class AddTurnoAtril1796320877525 implements MigrationInterface {
  name = "AddTurnoAtril1796320877525";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.createTable(
      new Table({
        name: "turno_atril_requests",
        engine: "InnoDB",
        columns: [
          {
            name: "id",
            type: "int",
            isPrimary: true,
            isGenerated: true,
            generationStrategy: "increment",
          },
          { name: "code_hash", type: "char", length: "64", charset: "utf8mb4" },
          {
            name: "ip_address",
            type: "varchar",
            length: "45",
            charset: "utf8mb4",
          },
          { name: "requested_at", type: "datetime" },
          { name: "expires_at", type: "datetime" },
          { name: "approved_at", type: "datetime", isNullable: true },
          { name: "approved_by_user_id", type: "int", isNullable: true },
          { name: "headquarter_id", type: "int", isNullable: true },
          {
            name: "device_token_hash",
            type: "char",
            length: "64",
            charset: "utf8mb4",
            isNullable: true,
          },
        ],
        indices: [
          {
            name: "uq_turno_atril_requests_code_hash",
            columnNames: ["code_hash"],
            isUnique: true,
          },
        ],
        foreignKeys: [
          {
            name: "fk_turno_atril_requests_user",
            columnNames: ["approved_by_user_id"],
            referencedTableName: "users",
            referencedColumnNames: ["id"],
            onDelete: "SET NULL",
          },
          {
            name: "fk_turno_atril_requests_site",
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
        name: "turno_atril_links",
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
          { name: "request_id", type: "int", isNullable: true },
          {
            name: "device_token_hash",
            type: "char",
            length: "64",
            charset: "utf8mb4",
            isNullable: true,
          },
          {
            name: "ip_address",
            type: "varchar",
            length: "45",
            charset: "utf8mb4",
          },
          { name: "linked_at", type: "datetime", isNullable: true },
          { name: "revoked_at", type: "datetime", isNullable: true },
          { name: "approved_by_user_id", type: "int", isNullable: true },
          {
            name: "created_at",
            type: "datetime",
            default: "CURRENT_TIMESTAMP",
          },
          {
            name: "updated_at",
            type: "datetime",
            default: "CURRENT_TIMESTAMP",
          },
        ],
        indices: [
          {
            name: "uq_turno_atril_links_site",
            columnNames: ["headquarter_id"],
            isUnique: true,
          },
          {
            name: "idx_turno_atril_links_device_token",
            columnNames: ["device_token_hash"],
          },
        ],
        foreignKeys: [
          {
            name: "fk_turno_atril_links_site",
            columnNames: ["headquarter_id"],
            referencedTableName: "headquarters",
            referencedColumnNames: ["id"],
            onDelete: "RESTRICT",
          },
          {
            name: "fk_turno_atril_links_request",
            columnNames: ["request_id"],
            referencedTableName: "turno_atril_requests",
            referencedColumnNames: ["id"],
            onDelete: "SET NULL",
          },
          {
            name: "fk_turno_atril_links_user",
            columnNames: ["approved_by_user_id"],
            referencedTableName: "users",
            referencedColumnNames: ["id"],
            onDelete: "SET NULL",
          },
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: "turno_atril_events",
        engine: "InnoDB",
        columns: [
          {
            name: "id",
            type: "int",
            isPrimary: true,
            isGenerated: true,
            generationStrategy: "increment",
          },
          { name: "headquarter_id", type: "int", isNullable: true },
          {
            name: "event_type",
            type: "enum",
            enum: ["ATRIL_REQUESTED", "ATRIL_APPROVED", "ATRIL_UNLINKED"],
          },
          { name: "user_id", type: "int", isNullable: true },
          {
            name: "ip_address",
            type: "varchar",
            length: "45",
            charset: "utf8mb4",
            isNullable: true,
          },
          {
            name: "detail",
            type: "varchar",
            length: "255",
            charset: "utf8mb4",
            isNullable: true,
          },
          {
            name: "created_at",
            type: "datetime",
            default: "CURRENT_TIMESTAMP",
          },
        ],
        foreignKeys: [
          {
            name: "fk_turno_atril_events_site",
            columnNames: ["headquarter_id"],
            referencedTableName: "headquarters",
            referencedColumnNames: ["id"],
            onDelete: "SET NULL",
          },
          {
            name: "fk_turno_atril_events_user",
            columnNames: ["user_id"],
            referencedTableName: "users",
            referencedColumnNames: ["id"],
            onDelete: "SET NULL",
          },
        ],
      }),
    );

    await queryRunner.query(
      "ALTER TABLE `turnos` ADD COLUMN `issue_channel` ENUM('PUBLIC','ATRILE') NOT NULL DEFAULT 'PUBLIC'",
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE `turnos` DROP COLUMN `issue_channel`");
    await queryRunner.dropTable("turno_atril_events");
    await queryRunner.dropTable("turno_atril_links");
    await queryRunner.dropTable("turno_atril_requests");
  }
}
