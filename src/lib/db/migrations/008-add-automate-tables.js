import { TABLES, buildCreateTableSql } from "../schema.js";

export default {
  version: 8,
  name: "add-automate-tables",
  up(db) {
    if (TABLES.automateConfig) {
      db.exec(buildCreateTableSql("automateConfig", TABLES.automateConfig));
    }
    
    if (TABLES.automateFailures) {
      db.exec(buildCreateTableSql("automateFailures", TABLES.automateFailures));
      for (const idx of TABLES.automateFailures.indexes || []) {
        db.exec(idx);
      }
    }

    try {
      db.exec(`ALTER TABLE automateConfig ADD COLUMN whatsappRecipient TEXT`);
    } catch (e) {
    }
  },
};
