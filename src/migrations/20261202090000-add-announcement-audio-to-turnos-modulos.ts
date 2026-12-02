import { MigrationInterface, QueryRunner } from "typeorm";

export class AddAnnouncementAudioToTurnosModulos20261202090000
  implements MigrationInterface
{
  name = "AddAnnouncementAudioToTurnosModulos20261202090000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "ALTER TABLE `turnos_modulos` ADD COLUMN `announcement_audio_key` VARCHAR(120) NULL",
    );
    await queryRunner.query(
      "ALTER TABLE `turnos_modulos` ADD COLUMN `announcement_audio_status` ENUM('READY','PENDING','FAILED','MISSING') NOT NULL DEFAULT 'MISSING'",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "ALTER TABLE `turnos_modulos` DROP COLUMN `announcement_audio_status`",
    );
    await queryRunner.query(
      "ALTER TABLE `turnos_modulos` DROP COLUMN `announcement_audio_key`",
    );
  }
}
