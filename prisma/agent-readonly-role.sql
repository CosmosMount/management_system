-- Provision manually as DBA against the intended business database.
-- Create a dedicated LOGIN role (password supplied securely by the operator),
-- with NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS,
-- CONNECTION LIMIT 10. Invoke psql with -v agent_role=<that role>.
-- No grants on business write tables or sequences are added.
GRANT CONNECT ON DATABASE :"DBNAME" TO :"agent_role";
GRANT USAGE ON SCHEMA public TO :"agent_role";
GRANT SELECT ON TABLE
  "Account", "AccountIdentity", "Person", "User", "UserRole", "SystemRoleAssignment",
  "Project", "ProjectMember", "Task", "TaskMember", "TaskPlanVersion", "TaskNode",
  "PlanVersionNode", "MilestoneNode", "MilestoneReview", "RevisionNode", "TerminationNode",
  "TerminationReview", "ProjectEstablishmentRequest", "ProjectEstablishmentRequestedTask",
  "PurchaseOrder", "PurchaseItem", "PurchaseApproval"
TO :"agent_role";
ALTER ROLE :"agent_role" SET default_transaction_read_only = on;
ALTER ROLE :"agent_role" SET statement_timeout = '2s';
ALTER ROLE :"agent_role" SET lock_timeout = '100ms';
