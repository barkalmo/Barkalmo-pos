-- Enforce tenant consistency at the database boundary.
-- These guards complement application authorization and remain effective for
-- background jobs, scripts, and future API routes.

CREATE OR REPLACE FUNCTION barkalmo_guard_product_barcode_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE product_org TEXT;
BEGIN
  SELECT "organizationId" INTO product_org FROM "Product" WHERE id = NEW."productId";
  IF product_org IS NULL OR product_org <> NEW."organizationId" THEN
    RAISE EXCEPTION 'Product barcode organization must match its product' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "ProductBarcode_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "productId" ON "ProductBarcode"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_product_barcode_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_inventory_balance_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE branch_org TEXT; product_org TEXT;
BEGIN
  SELECT "organizationId" INTO branch_org FROM "Branch" WHERE id = NEW."branchId";
  SELECT "organizationId" INTO product_org FROM "Product" WHERE id = NEW."productId";
  IF branch_org IS NULL OR product_org IS NULL OR branch_org <> product_org THEN
    RAISE EXCEPTION 'Inventory balance branch and product must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "InventoryBalance_tenant_guard"
BEFORE INSERT OR UPDATE OF "branchId", "productId" ON "InventoryBalance"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_inventory_balance_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_inventory_movement_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE branch_org TEXT; product_org TEXT;
BEGIN
  SELECT "organizationId" INTO branch_org FROM "Branch" WHERE id = NEW."branchId";
  SELECT "organizationId" INTO product_org FROM "Product" WHERE id = NEW."productId";
  IF NEW."organizationId" IS DISTINCT FROM branch_org OR NEW."organizationId" IS DISTINCT FROM product_org THEN
    RAISE EXCEPTION 'Inventory movement organization, branch, and product must match' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "InventoryMovement_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "branchId", "productId" ON "InventoryMovement"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_inventory_movement_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_membership_role_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE membership_org TEXT; role_org TEXT;
BEGIN
  SELECT "organizationId" INTO membership_org FROM "Membership" WHERE id = NEW."membershipId";
  SELECT "organizationId" INTO role_org FROM "Role" WHERE id = NEW."roleId";
  IF membership_org IS NULL OR role_org IS NULL OR membership_org <> role_org THEN
    RAISE EXCEPTION 'Membership and role must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "MembershipRole_tenant_guard"
BEFORE INSERT OR UPDATE OF "membershipId", "roleId" ON "MembershipRole"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_membership_role_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_membership_branch_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE membership_org TEXT; branch_org TEXT;
BEGIN
  SELECT "organizationId" INTO membership_org FROM "Membership" WHERE id = NEW."membershipId";
  SELECT "organizationId" INTO branch_org FROM "Branch" WHERE id = NEW."branchId";
  IF membership_org IS NULL OR branch_org IS NULL OR membership_org <> branch_org THEN
    RAISE EXCEPTION 'Membership and branch must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "MembershipBranch_tenant_guard"
BEFORE INSERT OR UPDATE OF "membershipId", "branchId" ON "MembershipBranch"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_membership_branch_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_employee_invitation_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE branch_org TEXT;
BEGIN
  SELECT "organizationId" INTO branch_org FROM "Branch" WHERE id = NEW."branchId";
  IF branch_org IS NULL OR branch_org <> NEW."organizationId" THEN
    RAISE EXCEPTION 'Employee invitation branch must belong to its organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "EmployeeInvitation_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "branchId" ON "EmployeeInvitation"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_employee_invitation_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_invitation_role_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE invitation_org TEXT; role_org TEXT;
BEGIN
  SELECT "organizationId" INTO invitation_org FROM "EmployeeInvitation" WHERE id = NEW."invitationId";
  SELECT "organizationId" INTO role_org FROM "Role" WHERE id = NEW."roleId";
  IF invitation_org IS NULL OR role_org IS NULL OR invitation_org <> role_org THEN
    RAISE EXCEPTION 'Invitation and assigned role must belong to the same organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "EmployeeInvitationRole_tenant_guard"
BEFORE INSERT OR UPDATE OF "invitationId", "roleId" ON "EmployeeInvitationRole"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_invitation_role_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_audit_event_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE branch_org TEXT;
BEGIN
  IF NEW."branchId" IS NOT NULL THEN
    SELECT "organizationId" INTO branch_org FROM "Branch" WHERE id = NEW."branchId";
    IF branch_org IS NULL OR branch_org <> NEW."organizationId" THEN
      RAISE EXCEPTION 'Audit event branch must belong to its organization' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "AuditEvent_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "branchId" ON "AuditEvent"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_audit_event_tenant();

CREATE OR REPLACE FUNCTION barkalmo_guard_sale_line_tenant()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sale_org TEXT; product_org TEXT;
BEGIN
  SELECT b."organizationId" INTO sale_org
  FROM "Sale" s JOIN "Branch" b ON b.id = s."branchId"
  WHERE s.id = NEW."saleId";
  SELECT "organizationId" INTO product_org FROM "Product" WHERE id = NEW."productId";
  IF sale_org IS NULL OR product_org IS NULL OR sale_org <> product_org THEN
    RAISE EXCEPTION 'Sale line product must belong to the sale branch organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "SaleLine_tenant_guard"
BEFORE INSERT OR UPDATE OF "saleId", "productId" ON "SaleLine"
FOR EACH ROW EXECUTE FUNCTION barkalmo_guard_sale_line_tenant();

-- Tenant ownership identifiers are immutable after creation. Moving an
-- entity between organizations must be an explicit migration, not an UPDATE.
CREATE OR REPLACE FUNCTION barkalmo_prevent_tenant_reassignment()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."organizationId" IS DISTINCT FROM OLD."organizationId" THEN
    RAISE EXCEPTION 'Organization ownership is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Branch_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Branch"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
CREATE TRIGGER "Product_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Product"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
CREATE TRIGGER "Role_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Role"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
CREATE TRIGGER "Membership_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "Membership"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
CREATE TRIGGER "EmployeeInvitation_organization_immutable"
BEFORE UPDATE OF "organizationId" ON "EmployeeInvitation"
FOR EACH ROW EXECUTE FUNCTION barkalmo_prevent_tenant_reassignment();
