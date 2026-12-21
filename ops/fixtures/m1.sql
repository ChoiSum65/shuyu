-- Local M0 journey readers only. Never overwrite a registered account.
UPDATE reader r SET avatar=x.avatar, bio=x.bio
FROM (VALUES
 ('island',3,'住在海边，习惯给朋友写信，也给陌生人留一张明信片。'),
 ('jade',9,'在美术馆看画，在回家的地铁上读书。'),
 ('pen',14,''),('holder',5,''),('invited',1,''),('queued',6,''),('meadow',7,''),('river',8,'')
) x(key,avatar,bio)
WHERE r.public_id=x.key AND r.avatar=0 AND r.bio=''
AND NOT EXISTS(SELECT 1 FROM reader_login WHERE reader_id=r.id);
