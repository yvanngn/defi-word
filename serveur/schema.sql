-- Le Défi : documents partagés du multijoueur. Rejouable sans risque (appliqué à chaque démarrage du serveur).
create table if not exists defi_docs (
  path text primary key,
  coll text generated always as (split_part(path, '/', 1)) stored,
  data jsonb not null,
  maj  timestamptz not null default clock_timestamp()
);
create index if not exists defi_docs_maj on defi_docs (maj);

-- maj vient toujours de l'horloge de la base
create or replace function defi_docs_maj() returns trigger language plpgsql as $$
begin
  new.maj := clock_timestamp();
  return new;
end $$;
create or replace trigger defi_docs_avant before insert or update on defi_docs
  for each row execute function defi_docs_maj();

-- Chaque écriture est annoncée (le chemin seul : un message NOTIFY est limité à 8000 octets)
create or replace function defi_docs_notifier() returns trigger language plpgsql as $$
begin
  perform pg_notify('defi_docs', new.path);
  return null;
end $$;
create or replace trigger defi_docs_apres after insert or update on defi_docs
  for each row execute function defi_docs_notifier();
