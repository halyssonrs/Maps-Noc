import os
from pathlib import Path
import shutil
import subprocess

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts/update-vm.sh"


@pytest.mark.parametrize("secure, old, new", [
    (False, "auth ", {}),
    (True, "auth mfa ", {"SOUL_AUTH_REQUIRED": "true", "SOUL_MFA_ADMIN_REQUIRED": "false"}),
])
def test_vm_updater_refuses_security_downgrade(tmp_path, secure, old, new):
    project = tmp_path / "checkout"
    (project / "scripts").mkdir(parents=True)
    shutil.copy(SCRIPT, project / "scripts/")
    for args in [
        ["init", "-q", "-b", "main"],
        ["add", "."],
        ["-c", "user.email=test@example.test", "-c", "user.name=Test", "commit", "-qm", "fake checkout"],
    ]:
        subprocess.run(["git", *args], cwd=project, check=True)
    mock_bin = tmp_path / "bin"
    mock_bin.mkdir()
    docker = mock_bin / "docker"
    expected = f"{project}/compose.yaml" + (f",{project}/compose.windows-secure.yaml" if secure else "")
    import json
    rendered = json.dumps({"services": {"api": {"environment": new}}})
    docker.write_text(f"""#!/usr/bin/env bash
case "$*" in
    "info --format "*) echo "mock" ;;
    *"config --quiet") ;;
    *"config --format json") printf '%s\n' '{rendered}' ;;
    "ps -aq "*) echo "0123456789ab" ;;
    "inspect "*config_files*) printf '%s\n' '{expected}' ;;
    "inspect "*Config.Env*) printf '%s\n' '{old}' ;;
    *) echo "unexpected docker mutation: $*" >&2; exit 20 ;;
esac
""")
    docker.chmod(0o755)
    age = mock_bin / "age"
    age.write_text("#!/bin/sh\nexit 20\n")
    age.chmod(0o755)
    result = subprocess.run(
        ["bash", "scripts/update-vm.sh", "--check"], cwd=project,
        env={**os.environ, "PATH": f"{mock_bin}:{os.environ['PATH']}", "SOUL_DOCKER_SUDO": "0",
             "SOUL_VM_INTEGRATION_PROBES": "0", "SOUL_VM_WINDOWS_SECURE": str(int(secure))},
        capture_output=True, text=True,
    )
    assert result.returncode == 1
    assert "desativaria login ou 2FA obrigatório" in result.stderr
    assert "unexpected docker mutation" not in result.stderr
