-- ProWinTech Migration Suite — PostgreSQL initialization script
-- Creates per-service databases and a shared read-only reporting user

\set ON_ERROR_STOP on

-- Service databases (each service connects with its own user)
CREATE USER pwt-migration_discovery WITH PASSWORD :'PWT_MS_DB_PASS_DISCOVERY';
CREATE DATABASE pwt-migration_discovery OWNER pwt-migration_discovery;

CREATE USER pwt-migration_topology WITH PASSWORD :'PWT_MS_DB_PASS_TOPOLOGY';
CREATE DATABASE pwt-migration_topology OWNER pwt-migration_topology;

CREATE USER pwt-migration_migration WITH PASSWORD :'PWT_MS_DB_PASS_MIGRATION';
CREATE DATABASE pwt-migration_migration OWNER pwt-migration_migration;

CREATE USER pwt-migration_auth WITH PASSWORD :'PWT_MS_DB_PASS_AUTH';
CREATE DATABASE pwt-migration_auth OWNER pwt-migration_auth;

CREATE USER pwt-migration_hyperv WITH PASSWORD :'PWT_MS_DB_PASS_HYPERV';
CREATE DATABASE pwt-migration_hyperv OWNER pwt-migration_hyperv;

CREATE USER pwt-migration_standalone WITH PASSWORD :'PWT_MS_DB_PASS_STANDALONE';
CREATE DATABASE pwt-migration_standalone OWNER pwt-migration_standalone;

CREATE USER pwt-migration_center WITH PASSWORD :'PWT_MS_DB_PASS_CENTER';
CREATE DATABASE pwt-migration_center OWNER pwt-migration_center;

CREATE USER pwt-migration_planning WITH PASSWORD :'PWT_MS_DB_PASS_PLANNING';
CREATE DATABASE pwt-migration_planning OWNER pwt-migration_planning;

CREATE USER pwt-migration_reports WITH PASSWORD :'PWT_MS_DB_PASS_REPORTS';
CREATE DATABASE pwt-migration_reports OWNER pwt-migration_reports;

-- Keycloak database
CREATE USER keycloak WITH PASSWORD :'KC_DB_PASSWORD';
CREATE DATABASE keycloak OWNER keycloak;

-- Shared read-only reporting user
CREATE USER pwt-migration_readonly WITH PASSWORD :'PWT_MS_DB_PASS_READONLY';
GRANT CONNECT ON DATABASE pwt-migration_reports TO pwt-migration_readonly;
\c pwt-migration_reports
GRANT USAGE ON SCHEMA public TO pwt-migration_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO pwt-migration_readonly;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO pwt-migration_readonly;
