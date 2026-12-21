CREATE TABLE queue_entry (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  copy_id bigint NOT NULL REFERENCES book_copy,
  reader_id bigint NOT NULL REFERENCES reader,
  joined_at timestamptz NOT NULL,
  left_at timestamptz,
  UNIQUE (copy_id, id)
);
CREATE INDEX queue_order ON queue_entry(copy_id,joined_at,id);
-- M0 仅实现已发出邀请阶段的只读查询。后续阶段逐版迁移。
CREATE TABLE circulation_cycle (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cycle_ref varchar(48) NOT NULL UNIQUE,
  copy_id bigint NOT NULL REFERENCES book_copy,
  selected_entry bigint NOT NULL,
  invited_at timestamptz NOT NULL,
  closed_at timestamptz,
  FOREIGN KEY (copy_id,selected_entry) REFERENCES queue_entry(copy_id,id)
);
