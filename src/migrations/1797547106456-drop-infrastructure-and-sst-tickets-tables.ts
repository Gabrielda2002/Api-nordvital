import { MigrationInterface, QueryRunner } from "typeorm";

export class DropInfrastructureAndSstTicketsTables1797547106456
    implements MigrationInterface
{
    name = "DropInfrastructureAndSstTicketsTables1797547106456";

    private readonly tables = [
        "infrastructure_attachments",
        "infrastructure_comments",
        "infrastructure_tickets",
        "infrastructure_categories",
        "sst_attachments",
        "sst_comments",
        "sst_tickets",
        "sst_categories",
    ];

    public async up(queryRunner: QueryRunner): Promise<void> {
        for (const name of this.tables) {
            await queryRunner.dropTable(name, true);
        }
    }

    public async down(): Promise<void> {
        throw new Error("Migración irreversible: restaurar las tablas desde un respaldo.");
    }
}
