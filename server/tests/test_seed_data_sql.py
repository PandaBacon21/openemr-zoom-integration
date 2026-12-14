from collections import Counter
from pathlib import Path
import re


def _demo_sql_text() -> str:
    repo_root = Path(__file__).resolve().parents[2]
    seed_dir = repo_root / "seed_data"
    # Seed is split into ordered 0N_*.sql files; concatenate them in order to
    # match what seed.sh feeds to mariadb.
    sql_paths = sorted(seed_dir.glob("0[1-7]_*.sql"))
    assert sql_paths, f"No 0N_*.sql files found in {seed_dir}"
    return "\n".join(p.read_text(encoding="utf-8") for p in sql_paths)


def _reset_script_text() -> str:
    repo_root = Path(__file__).resolve().parents[2]
    reset_path = repo_root / "seed_data" / "reset.sh"
    assert reset_path.exists(), f"Missing reset script file: {reset_path}"
    return reset_path.read_text(encoding="utf-8")


def _seed_script_text() -> str:
    repo_root = Path(__file__).resolve().parents[2]
    seed_path = repo_root / "seed_data" / "seed.sh"
    assert seed_path.exists(), f"Missing seed script file: {seed_path}"
    return seed_path.read_text(encoding="utf-8")


def _patient_insert_values(text: str) -> str:
    matches = list(re.finditer(
        r"INSERT INTO `patient_data`\s*\(.*?\)\s*VALUES(?P<values>.*?);\n",
        text,
        flags=re.DOTALL,
    ))
    assert matches, "Could not find patient_data INSERT statement"
    return "\n".join(match.group("values") for match in matches)


def test_users_insert_includes_npi_column():
    text = _demo_sql_text()

    match = re.search(
        r"INSERT INTO `users`\s*\((?P<columns>.*?)\)\s*VALUES",
        text,
        flags=re.DOTALL,
    )
    assert match is not None, "Could not find users INSERT statement"
    columns = match.group("columns")

    assert "`npi`" in columns


def test_provider_seed_rows_include_expected_npi_values():
    text = _demo_sql_text()

    expected_npis = {
        "1234567890",
        "1234567891",
        "1234567892",
        "1234567893",
    }

    for npi in expected_npis:
        assert f"'{npi}'" in text, f"Expected NPI {npi} not found in seed_data SQL"


def test_seed_data_includes_users_secure_rows_for_staff_logins():
    text = _demo_sql_text()

    assert "INSERT INTO users_secure" in text
    for username in ["moconnor", "erodriguez", "amiller", "mthompson", "blee", "amartin", "bwilliams", "hsong"]:
        assert f"'{username}'" in text


def test_seed_sql_contains_no_password_hashes():
    # Passwords come from DEMO_USER_PASSWORD in .env; seed.sh hashes it into
    # @demo_password_hash. A hash literal here would put credentials in git.
    text = _demo_sql_text()

    assert not re.search(r"\$2[aby]\$\d\d\$", text), (
        "bcrypt hash literal found in seed SQL — use @demo_password_hash"
    )
    assert "@demo_password_hash" in text


def test_seed_script_hashes_demo_password_from_env():
    text = _seed_script_text()

    assert "DEMO_USER_PASSWORD" in text
    assert "SET @demo_password_hash" in text


def test_contact_center_users_are_fhir_visible_but_not_schedulable():
    text = _demo_sql_text()

    contact_center_section = text.split("-- FRONT OFFICE / CONTACT CENTER STAFF", 1)[1]
    assert "`physician_type`, `npi`" in contact_center_section
    assert contact_center_section.count(" 'physician',") == 6
    assert contact_center_section.count("'Contact Center'") == 6
    assert contact_center_section.count(" 0, 'physician'") == 6
    assert contact_center_section.count("'Contact Center Admin'") == 6
    assert " 3, 0, 'physician'" in contact_center_section
    assert contact_center_section.count(" 2, 0, 'physician'") == 4
    assert " 1, 0, 'physician'" in contact_center_section
    for npi in [
        "1234567908",
        "1234567909",
        "1234567910",
        "1234567911",
        "1234567912",
        "1234567913",
    ]:
        assert f"'{npi}'" in contact_center_section


def _patches_dir() -> Path:
    """openemr/patches/ on the host; the container mounts it at /patches."""
    candidates = [
        Path(__file__).resolve().parents[2] / "openemr" / "patches",
        Path("/patches"),
    ]
    for candidate in candidates:
        if candidate.is_dir():
            return candidate
    raise AssertionError(f"Could not locate openemr/patches; tried {candidates}")


def test_appointment_form_excludes_non_calendar_users():
    appointment_form = (_patches_dir() / "add_edit_event.php").read_text(encoding="utf-8")

    assert '"authorized != 0 AND active = 1 AND calendar = 1' in appointment_form


def test_seed_data_includes_patient_portal_credentials_for_demo_patients():
    text = _demo_sql_text()

    assert "INSERT IGNORE INTO patient_access_onsite" in text
    for portal_username in [
        "james.harrison",
        "sofia.reyes",
        "david.kim",
        "rachel.nguyen",
        "carlos.mendez",
        "linda.whitaker",
    ]:
        assert f"'{portal_username}'" in text


def test_seed_data_uses_reserved_patient_email_addresses():
    text = _demo_sql_text()
    patient_values = _patient_insert_values(text)
    emails = re.findall(r"'([^']+@[^']+)'", patient_values)

    assert len(emails) == 108
    assert all(email.endswith("@example.org") for email in emails)


def test_seed_data_expands_patient_panel_to_108_records():
    text = _demo_sql_text()
    patient_values = _patient_insert_values(text)
    pids = re.findall(r"\(\s*(\d+),\s*UNHEX", patient_values)

    assert len(pids) == 108
    assert len(set(pids)) == 108
    assert pids[0] == "100"
    assert pids[-1] == "207"


def test_seed_data_assigns_six_patients_per_panel_provider():
    text = _demo_sql_text()
    patient_values = _patient_insert_values(text)
    rows = re.findall(r"'[^']+@example\.org',\s*(\d+),\s*'(\d+)'", patient_values)
    provider_by_pid = {int(pid): int(provider_id) for provider_id, pid in rows}

    for provider_id, pid in re.findall(r"UPDATE patient_data SET .*?providerID=(\d+) WHERE pid=(\d+);", text):
        provider_by_pid[int(pid)] = int(provider_id)

    counts = Counter(provider_by_pid.values())

    assert len(rows) == 108
    assert len(provider_by_pid) == 108
    for provider_id in [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 25, 26, 27, 37]:
        assert counts[provider_id] == 6


def test_seed_data_assigns_synthetic_ssns_to_seeded_patients():
    text = _demo_sql_text()

    assert (
        "UPDATE patient_data SET ss = CONCAT('90010', LPAD(pid, 4, '0')) "
        "WHERE pid BETWEEN 100 AND 207;"
    ) in text


def test_seed_data_uses_only_reserved_example_email_addresses():
    text = _demo_sql_text()
    emails = re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+", text)

    assert emails
    assert all(email.endswith("@example.org") for email in emails)


def test_seed_script_loads_demo_sql_without_email_override():
    text = _seed_script_text()

    assert "SEED_EMAIL" not in text
    assert "SEED_EMAIL_PLACEHOLDER" not in text
    assert "0[1-7]_*.sql" in text
    assert "docker exec -i" in text


def test_reset_script_cleans_up_new_demo_auth_tables():
    text = _reset_script_text()

    assert "DELETE FROM users_secure" in text
    assert "DELETE FROM patient_access_onsite" in text
    assert "DELETE FROM gacl_aro" in text


def test_seed_sets_default_open_tabs_layout():
    """Seed enforces the Zoomly Default Open Tabs layout: Flow Board first
    (seq 10, default + active), upserted so re-seeds don't duplicate rows."""
    text = _demo_sql_text()

    assert "list_id='default_open_tabs'" in text or "'default_open_tabs'" in text
    # Flow Board leads, is the default tab, and is active.
    assert re.search(
        r"'default_open_tabs',\s*'flb',\s*'Flow Board',\s*10,\s*1,\s*1,",
        text,
    ), "Flow Board should be seq 10, active, default"
    # Idempotent upsert on the composite PK.
    assert "ON DUPLICATE KEY UPDATE" in text


def test_seed_grants_physicians_address_book_acl():
    """Seed extends the Physicians ('doc') group's view ACL to admin/practice
    so providers can open the Address Book / receive the provider screen-pop."""
    text = _demo_sql_text()

    assert "gacl_aco_map" in text
    assert "g.value = 'doc'" in text
    assert "'admin', 'practice'" in text
    # Guarded so a re-seed doesn't insert a duplicate map row.
    assert "NOT EXISTS" in text


def test_reset_reverts_default_open_tabs_and_address_book_acl():
    """Full reset restores stock: Calendar-first tabs and Administrators-only
    admin/practice (drops the Physicians Address Book grant)."""
    text = _reset_script_text()

    # Stock ordering leads with Calendar at seq 10.
    assert re.search(
        r"'default_open_tabs',\s*'cal',\s*'Calendar',\s*10,",
        text,
    ), "Reset should restore Calendar to seq 10 (stock)"
    # The Physicians admin/practice grant is removed.
    assert "DELETE FROM gacl_aco_map" in text
    assert "g.value = 'doc'" in text
