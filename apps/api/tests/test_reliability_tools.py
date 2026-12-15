"""Shell entry-point guardrails without a Docker daemon or external network."""
import hashlib
import os
from pathlib import Path
import subprocess

REPOSITORY = Path(__file__).resolve().parents[3]


def run(*args, env=None, cwd=REPOSITORY):
    return subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True, timeout=10)


def executable(path, content):
    path.write_text("#!/usr/bin/env bash\nset -euo pipefail\n" + content)
    path.chmod(0o700)


def test_disposable_restore_rejects_tampered_archive_before_docker(tmp_path):
    archive = tmp_path / "synthetic.dump.age"
    archive.write_bytes(b"altered")
    checksum = hashlib.sha256(b"original").hexdigest()
    archive.with_suffix(".age.sha256").write_text(f"{checksum}  original.dump.age\n")
    identity = tmp_path / "identity.txt"
    identity.write_text("synthetic")
    executable(tmp_path / "docker", 'touch "$MOCK_DOCKER_CALLED"\n')
    called = tmp_path / "called"
    result = run("bash", "scripts/verify-backup.sh", str(archive), str(identity),
                 env={**os.environ, "MOCK_DOCKER_CALLED": str(called), "PATH": f"{tmp_path}:{os.environ['PATH']}"})
    assert result.returncode == 1
    assert "Checksum inválido" in result.stderr
    assert not called.exists()


def test_update_refuses_dirty_tree_without_compose(tmp_path):
    checkout = tmp_path / "checkout"
    scripts = checkout / "scripts"
    scripts.mkdir(parents=True)
    assert run("git", "init", "-b", "main", cwd=checkout).returncode == 0
    script = scripts / "update-vm.sh"
    script.write_text((REPOSITORY / "scripts/update-vm.sh").read_text())
    executable(tmp_path / "docker", 'touch "$MOCK_DOCKER_CALLED"\n')
    executable(tmp_path / "age", "exit 0\n")
    called = tmp_path / "called"
    result = run("bash", str(script), "--check",
                 env={**os.environ, "MOCK_DOCKER_CALLED": str(called), "PATH": f"{tmp_path}:{os.environ['PATH']}"})
    assert result.returncode == 1
    assert "árvore limpa" in result.stderr
    assert not called.exists()


def test_base_backup_refuses_postgres_in_different_checkout(tmp_path):
    recipient = tmp_path / "recipients.txt"
    recipient.write_text("synthetic")
    executable(tmp_path / "age", "exit 0\n")
    executable(tmp_path / "docker", """
case "$1" in
  compose) echo aaaaaaaaaaaa ;;
  inspect) echo /other-checkout ;;
  *) exit 99 ;;
esac
""")
    backup = tmp_path / "backup"
    result = run("bash", "scripts/backup.sh", "base", "--project-name", "soul-synthetic",
                 env={**os.environ, "SOUL_BACKUP_DIR": str(backup), "SOUL_BACKUP_RECIPIENTS": str(recipient),
                      "PATH": f"{tmp_path}:{os.environ['PATH']}"})
    assert result.returncode == 1
    assert "não pertence a este checkout" in result.stderr
    assert not backup.exists()


def test_vm_apply_backs_up_then_builds_migrates_and_checks_health(tmp_path):
    if os.geteuid() == 0:
        import pytest
        pytest.skip("O atualizador deve ser exercitado como dono não root do checkout.")
    remote, checkout = tmp_path / "remote", tmp_path / "checkout"
    remote.mkdir()
    assert run("git", "init", "-b", "main", cwd=remote).returncode == 0
    scripts = remote / "scripts"
    scripts.mkdir()
    for name in ("update-vm.sh", "backup.sh"):
        (scripts / name).write_text((REPOSITORY / "scripts" / name).read_text())
    (remote / "compose.yaml").write_text("# synthetic\n")
    git_env = {**os.environ, "GIT_AUTHOR_NAME": "Synthetic", "GIT_COMMITTER_NAME": "Synthetic",
               "GIT_AUTHOR_EMAIL": "author@example.test", "GIT_COMMITTER_EMAIL": "author@example.test"}
    assert run("git", "add", ".", cwd=remote).returncode == 0
    assert run("git", "commit", "-m", "base", cwd=remote, env=git_env).returncode == 0
    assert run("git", "clone", str(remote), str(checkout)).returncode == 0
    (remote / "next.txt").write_text("revised\n")
    assert run("git", "add", ".", cwd=remote).returncode == 0
    assert run("git", "commit", "-m", "next", cwd=remote, env=git_env).returncode == 0
    target = run("git", "rev-parse", "HEAD", cwd=remote).stdout.strip()

    mock = tmp_path / "mock"
    mock.mkdir()
    executable(mock / "sudo", '[[ "$1" == -n ]]; shift; exec "$@"\n')
    executable(mock / "age", "cat\n")
    executable(mock / "curl", '''
[[ "$*" == *"/internal/ready" ]]
printf 'health\n' >>"$MOCK_LOG"
printf '{"status":"ready"}'
''')
    executable(mock / "docker", '''
printf '%s\n' "$*" >>"$MOCK_LOG"
case "$1" in
    info) echo '26.1' ;;
    inspect)
        case "$3" in
            *working_dir*) pwd -P ;;
            *State.Health*) echo healthy ;;
            *config_files*) echo "${MOCK_CONFIG_FILES:-$(pwd -P)/compose.yaml}" ;;
            *Mounts*) echo soul-maps-noc-limpo_postgres_data ;;
            *Config.Env*) echo "" ;;
            *) exit 99 ;;
        esac
        ;;
    ps) [[ "$2" != -aq ]] || echo bbbbbbbbbbbb ;;
    compose)
        [[ "$*" == *' --project-name soul-maps-noc-limpo '* ]]
        case "$*" in
            *" ps --status running -q postgres") echo aaaaaaaaaaaa ;;
            *" exec -T postgres "*) printf 'synthetic dump fixture\n' ;;
            *" port api 8000") echo '127.0.0.1:8000' ;;
            *" config --format json") echo '{"services":{"api":{"environment":{}}}}' ;;
            *" config --quiet"|*" build api"|*" run -T --rm --no-deps inventory-migrate"|*" up -d --no-deps api") ;;
            *) exit 99 ;;
        esac
        ;;
    *) exit 99 ;;
esac
''')
    log, recipient, backup = (tmp_path / name for name in ("log", "recipients.txt", "backups"))
    recipient.write_text("synthetic")
    env = {**git_env, "PATH": f"{mock}:{os.environ['PATH']}", "MOCK_LOG": str(log), "SOUL_DOCKER_SUDO": "1",
           "SOUL_BACKUP_RECIPIENTS": str(recipient), "SOUL_BACKUP_DIR": str(backup),
           "SOUL_VM_PROJECT": "soul-maps-noc-limpo"}
    check = run("bash", "scripts/update-vm.sh", "--check", cwd=checkout, env=env)
    assert check.returncode == 0, check.stderr
    assert target in check.stdout and not (checkout / "next.txt").exists() and not backup.exists()
    mismatch = run("bash", "scripts/update-vm.sh", "--check", cwd=checkout,
                   env={**env, "MOCK_CONFIG_FILES": str(checkout / "compose.yaml") + ",custom.yaml"})
    assert mismatch.returncode == 1 and "Arquivos Compose" in mismatch.stderr

    denied = run("bash", "scripts/update-vm.sh", "--apply", "0" * 40, cwd=checkout, env=env)
    assert denied.returncode == 1
    assert not backup.exists()
    log.write_text("")
    applied = run("bash", "scripts/update-vm.sh", "--apply", target, cwd=checkout, env=env)
    assert applied.returncode == 0, applied.stderr
    assert run("git", "rev-parse", "HEAD", cwd=checkout).stdout.strip() == target
    assert len(list(backup.glob("*.dump.age"))) == len(list(backup.glob("*.sha256"))) == 1
    phases = ["exec -T postgres", "build api", "run -T --rm --no-deps inventory-migrate", "up -d --no-deps api", "health\n"]
    trace = log.read_text()
    assert [trace.index(p) for p in phases] == sorted(trace.index(p) for p in phases)
    assert " down " not in trace and " rm -v " not in trace
