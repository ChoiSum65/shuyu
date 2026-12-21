-- Optional, edition-specific bibliographic metadata. Never infer it from reader notes.
ALTER TABLE edition
  ADD COLUMN author_country varchar(80),
  ADD COLUMN synopsis text;
