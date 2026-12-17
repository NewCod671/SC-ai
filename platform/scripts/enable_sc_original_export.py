"""Opt in an existing standard only when it exactly matches the supplied SC controls."""
from sqlalchemy import select
from app.models import Standard
from app.reporting import native_sc

def enable(db):
    matches = []
    for standard in db.scalars(select(Standard)):
        try:
            native_sc.validate_controls(standard.controls)
        except ValueError:
            continue
        matches.append(standard)
    if len(matches) != 1:
        raise ValueError("Select exactly one matching SC standard")
    standard = matches[0]
    if standard.mapping.get('export_profile') == native_sc.PROFILE:
        return standard.id, False
    standard.mapping = {**standard.mapping, 'export_profile':native_sc.PROFILE}
    return standard.id, True
