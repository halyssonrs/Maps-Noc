import json
import os
from pathlib import Path

import psycopg
from fastapi import HTTPException, Request
from psycopg.rows import dict_row


def connect_database():
    password_file = os.getenv("SOUL_DB_PASSWORD_FILE")
    config = {"password": Path(password_file).read_text().strip()} if password_file else {}
    return psycopg.connect(os.getenv("SOUL_DATABASE_URL", ""), row_factory=dict_row, connect_timeout=4, **config)


def database(request: Request):
    try:
        with connect_database() as connection:
            if request.method in ("POST", "PATCH", "PUT", "DELETE") and request.url.path.startswith(("/api/v1/inventory/", "/api/v1/ports/")):
                account = getattr(request.state, "account", {})
                connection.execute(
                    "SELECT set_config('soul.inventory_actor', %s, true), set_config('soul.inventory_request', %s, true)",
                    (str(account.get("id", "")), str(request.state.request_id)),
                )
            yield connection
    except (psycopg.errors.UniqueViolation, psycopg.errors.ExclusionViolation) as error:
        conflicts = {
            "connected_duplex_port": "Remova o vínculo duplex antes de editar os dados físicos da porta.",
            "asset_code_key": "Este código de equipamento já está em uso, inclusive na lixeira. Edite o cadastro existente, restaure-o ou informe outro código. Para OLTs, switches, CTOs, ONUs e postes, é possível deixar o código em branco.",
            "asset_mount_slot_idx": "A posição (U) escolhida já está ocupada neste rack. Escolha outra posição ou revise a montagem existente.",
        }
        raise HTTPException(409, conflicts.get(error.diag.constraint_name, "O código, modelo, porta, login ou fibra já está em uso.")) from error
    except psycopg.errors.ForeignKeyViolation as error:
        raise HTTPException(409, "Um dos registros vinculados não existe mais.") from error
    except psycopg.errors.CheckViolation as error:
        rack_errors = {
            "port_transceiver_compatibility": "O módulo óptico não é compatível com o tipo de porta ou formato selecionado.",
            "manual_rack_range": "O equipamento não cabe no rack na posição e altura informadas.",
            "manual_rack_overlap": "A posição ou parte da altura em U já está ocupada no rack.",
            "manual_rack_resize": "A nova altura do rack colide com equipamentos montados.",
        }
        raise HTTPException(422, rack_errors.get(error.diag.constraint_name, "Os dados não atendem às regras do inventário.")) from error
    except (psycopg.errors.InvalidSchemaName, psycopg.errors.UndefinedTable, psycopg.errors.UndefinedColumn) as error:
        raise HTTPException(503, "O esquema do inventário ainda não foi atualizado.") from error
    except (psycopg.errors.OperationalError, FileNotFoundError) as error:
        raise HTTPException(503, "Banco de dados do inventário indisponível.") from error
    except psycopg.errors.DatabaseError as error:
        raise HTTPException(422, "Os dados não atendem às regras do inventário.") from error


def point_json(point):
    return json.dumps({"type": "Point", "coordinates": point})


def line_json(line):
    if len(set(line)) < 2:
        raise HTTPException(422, "O traçado do cabo precisa de pelo menos dois pontos distintos.")
    return json.dumps({"type": "LineString", "coordinates": line})
