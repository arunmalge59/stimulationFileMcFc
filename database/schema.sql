-- ============================================================================
--  Stimulation File Builder  -  MySQL schema
--  Database : stimulationMcFc
--  Run this whole file once in MySQL Workbench (File > Open SQL Script > Run).
--  Works on MySQL 5.7+, MySQL 8.x and MariaDB 10.4+.
--
--  Working tables  : cleared every time the backend starts and every time the
--                    web page is opened (same as the old SQLite work.db).
--  Kept for ever   : `merchants` (style -> merchant master data).
-- ============================================================================
CREATE DATABASE IF NOT EXISTS stimulationMcFc CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE stimulationMcFc;

CREATE TABLE IF NOT EXISTS uploads (
  id          INT NOT NULL AUTO_INCREMENT,
  kind        VARCHAR(20)  NOT NULL,            -- po | oe | forecast | plan | selection
  format      VARCHAR(100) NULL,                -- detected file format / brand group
  filename    VARCHAR(500) NULL,
  uploaded_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  n_rows      INT          NOT NULL DEFAULT 0,
  detail      LONGTEXT     NULL,                -- json: sheet, columns used, warnings ...
  PRIMARY KEY (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS po_lines (
  id        BIGINT      NOT NULL AUTO_INCREMENT,
  upload_id INT         NOT NULL,
  style     VARCHAR(20) NOT NULL,
  ehd       DATE        NOT NULL,
  monday    DATE        NOT NULL,
  qty       DOUBLE      NOT NULL,
  unit      VARCHAR(20) NULL,                   -- unit number of the MC row (25, 37, 43, 49 ...); NULL when the file has no UNIT column
  PRIMARY KEY (id),
  KEY ix_po_style (style, monday),
  KEY ix_po_upload (upload_id),
  CONSTRAINT fk_po_upload FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS po_conflicts (         -- same unit + style found in two MC files
  id        BIGINT       NOT NULL AUTO_INCREMENT,
  upload_id INT          NOT NULL,
  style     VARCHAR(20)  NOT NULL,
  unit      VARCHAR(20)  NULL,
  old_file  VARCHAR(500) NULL,
  new_file  VARCHAR(500) NULL,
  old_qty   DOUBLE       NULL,
  new_qty   DOUBLE       NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_conf_upload FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fc_weekly (
  id        BIGINT      NOT NULL AUTO_INCREMENT,
  upload_id INT         NOT NULL,
  style     VARCHAR(20) NOT NULL,
  monday    DATE        NOT NULL,
  qty       DOUBLE      NOT NULL,
  PRIMARY KEY (id),
  KEY ix_fc_style (style, monday),
  CONSTRAINT fk_fc_upload FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS plan_rows (
  id         INT          NOT NULL AUTO_INCREMENT,
  seq        INT          NULL,
  upload_id  INT          NULL,
  group_name VARCHAR(200) NULL,
  row_name   VARCHAR(200) NULL,
  merchant   VARCHAR(200) NULL,
  order_desc VARCHAR(500) NULL,
  customer   VARCHAR(300) NULL,
  prod_date  DATE         NULL,
  is_total   TINYINT      NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_plan_rows_seq (seq),
  CONSTRAINT fk_planrows_upload FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS plan_qty (
  id          BIGINT NOT NULL AUTO_INCREMENT,
  plan_row_id INT    NOT NULL,
  monday      DATE   NOT NULL,
  qty         DOUBLE NOT NULL,
  PRIMARY KEY (id),
  KEY ix_plan_qty (plan_row_id),
  CONSTRAINT fk_planqty_row FOREIGN KEY (plan_row_id) REFERENCES plan_rows(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS plan_blocks (
  style         VARCHAR(20)  NOT NULL,
  seq           INT          NULL,
  upload_id     INT          NULL,
  group_name    VARCHAR(200) NULL,
  merchant      VARCHAR(200) NULL,
  style_label   VARCHAR(500) NULL,
  selection_qty DOUBLE       NULL,
  pcd           DATE         NULL,
  stock         DOUBLE       NULL,
  production    DOUBLE       NULL,
  plan_row_ids  TEXT         NULL,              -- json list of plan_rows.id
  PRIMARY KEY (style)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS prev_po (
  id        BIGINT      NOT NULL AUTO_INCREMENT,
  upload_id INT         NULL,
  style     VARCHAR(20) NOT NULL,
  kind      VARCHAR(10) NOT NULL,               -- L | M | week
  monday    DATE        NULL,
  qty       DOUBLE      NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_prev_upload FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS adjustments (
  id         INT          NOT NULL AUTO_INCREMENT,
  style      VARCHAR(20)  NOT NULL,
  monday     DATE         NOT NULL,
  delta      DOUBLE       NOT NULL,
  note       VARCHAR(500) NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS selection (
  id        BIGINT      NOT NULL AUTO_INCREMENT,
  upload_id INT         NOT NULL,
  unit      VARCHAR(20) NOT NULL,
  style     VARCHAR(20) NOT NULL,
  qty       DOUBLE      NULL,
  pcd       DATE        NULL,
  stock     DOUBLE      NULL,
  src_row   INT         NULL,
  PRIMARY KEY (id),
  KEY ix_sel (unit, style),
  CONSTRAINT fk_sel_upload FOREIGN KEY (upload_id) REFERENCES uploads(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- (the old SQLite columns were called `key` and `value`; `key` is a reserved word in MySQL)
CREATE TABLE IF NOT EXISTS settings (
  setting_key   VARCHAR(100) NOT NULL,
  setting_value TEXT         NULL,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------- merchant master (persistent)
CREATE TABLE IF NOT EXISTS merchants (
  style    VARCHAR(20)  NOT NULL,
  merchant VARCHAR(200) NOT NULL,
  PRIMARY KEY (style)
) ENGINE=InnoDB;

INSERT IGNORE INTO merchants (style, merchant) VALUES
  ('123696', 'Praveen/Prakash'),
  ('127394', 'Praveen/Prakash'),
  ('333292', 'Praveen/Prakash'),
  ('359372', 'Praveen/Prakash'),
  ('359423', 'Praveen/Prakash'),
  ('110279', 'Praveen/Prakash'),
  ('348014', 'Praveen/Prakash'),
  ('337820', 'Praveen/Prakash'),
  ('104441', 'Vinod'),
  ('116954', 'Vinod'),
  ('338176', 'Vinod'),
  ('362186', 'Vinod'),
  ('308169', 'Adith/Vinesh'),
  ('332726', 'Adith/Vinesh'),
  ('332747', 'Adith/Vinesh'),
  ('346706', 'Adith/Vinesh'),
  ('347182', 'Adith/Vinesh'),
  ('359381', 'Adith/Vinesh'),
  ('384387', 'Adith/Vinesh'),
  ('305517', 'Bharath/Manoj'),
  ('347067', 'Bharath/Manoj'),
  ('354452', 'Bharath/Manoj'),
  ('376279', 'Bharath/Manoj'),
  ('391647', 'Bharath/Manoj'),
  ('391689', 'Bharath/Manoj'),
  ('391701', 'Bharath/Manoj'),
  ('391708', 'Bharath/Manoj'),
  ('391710', 'Bharath/Manoj'),
  ('391745', 'Bharath/Manoj'),
  ('306560', 'Bharath/Manoj'),
  ('332373', 'Bharath/Manoj'),
  ('341636', 'Bharath/Manoj'),
  ('345959', 'Bharath/Manoj'),
  ('362566', 'Bharath/Manoj'),
  ('378627', 'Bharath/Manoj'),
  ('116110', 'Vinod'),
  ('306447', 'Vinod'),
  ('362128', 'Vinod'),
  ('327264', 'Vinod'),
  ('357844', 'Vinod'),
  ('331843', 'Bharath/Manoj'),
  ('126402', 'Vinod'),
  ('377979', 'Bharath/Manoj'),
  ('113992', 'Adith/Vinesh'),
  ('327102', 'Adith/Vinesh'),
  ('347183', 'Adith/Vinesh'),
  ('352054', 'Adith/Vinesh'),
  ('341568', 'Bharath/Manoj'),
  ('345947', 'Bharath/Manoj'),
  ('374439', 'Bharath/Manoj'),
  ('378763', 'Bharath/Manoj'),
  ('100997', 'Praveen/Prakash'),
  ('115186', 'Vinod'),
  ('356261', 'Vinod'),
  ('124968', 'Vinod'),
  ('341777', 'Vinod');
