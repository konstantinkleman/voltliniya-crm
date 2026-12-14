from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from ..auth import director
from ..db import get_db
from ..schemas import ActivityCreate, ActivityOut, LeadConvert, LeadCreate, LeadDetail, LeadOut, LeadStage, LeadUpdate, ObjectOut
from .objects import object_out

router = APIRouter(prefix="/api/leads", tags=["leads"])


def _get(db: Session, lid: int) -> m.Lead:
    lead = db.get(m.Lead, lid)
    if not lead:
        raise HTTPException(404, "Заявка не найдена")
    return lead


def _activity(db: Session, lead: m.Lead, user: m.User, kind: str, text: str):
    db.add(m.LeadActivity(lead_id=lead.id, kind=kind, text=text, user_id=user.id))


def _detail(lead: m.Lead) -> LeadDetail:
    d = LeadDetail.model_validate(lead)
    d.activities = [ActivityOut(id=a.id, kind=a.kind, text=a.text, created_at=a.created_at,
                                user_name=a.user.name if a.user else None) for a in lead.activities]
    return d


@router.get("", response_model=list[LeadOut])
def list_leads(stage: str | None = None, source: str | None = None, include_closed: bool = True,
               _: m.User = Depends(director), db: Session = Depends(get_db)):
    qs = select(m.Lead).order_by(m.Lead.updated_at.desc())
    if stage:
        qs = qs.where(m.Lead.stage == stage)
    if source:
        qs = qs.where(m.Lead.source == source)
    if not include_closed:
        qs = qs.where(m.Lead.stage.not_in(["won", "lost"]))
    return db.scalars(qs).all()


@router.post("", response_model=LeadDetail)
def create_lead(data: LeadCreate, user: m.User = Depends(director), db: Session = Depends(get_db)):
    if data.source not in m.SOURCES:
        raise HTTPException(400, "Неизвестный источник")
    lead = m.Lead(**data.model_dump())
    db.add(lead)
    db.flush()
    txt = "Заявка создана"
    if lead.lead_cost:
        txt += f", стоимость лида {lead.lead_cost:.0f} ₽"
    _activity(db, lead, user, "stage", txt)
    db.commit()
    db.refresh(lead)
    return _detail(lead)


@router.get("/{lid}", response_model=LeadDetail)
def get_lead(lid: int, _: m.User = Depends(director), db: Session = Depends(get_db)):
    return _detail(_get(db, lid))


@router.patch("/{lid}", response_model=LeadDetail)
def update_lead(lid: int, data: LeadUpdate, _: m.User = Depends(director), db: Session = Depends(get_db)):
    lead = _get(db, lid)
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(lead, k, v)
    db.commit()
    db.refresh(lead)
    return _detail(lead)


@router.post("/{lid}/stage", response_model=LeadDetail)
def set_stage(lid: int, data: LeadStage, user: m.User = Depends(director), db: Session = Depends(get_db)):
    lead = _get(db, lid)
    if data.stage not in m.LEAD_STAGES:
        raise HTTPException(400, "Неизвестный этап")
    if data.stage == "won":
        raise HTTPException(400, "Этап «Договор» ставится через создание объекта")
    if data.stage == "lost" and not data.lost_reason:
        raise HTTPException(400, "Укажите причину отказа")
    if lead.stage == "won":
        raise HTTPException(400, "Заявка уже стала объектом")
    lead.stage = data.stage
    lead.lost_reason = data.lost_reason if data.stage == "lost" else None
    txt = m.LEAD_STAGE_NAMES[data.stage]
    if data.lost_reason:
        txt += f": {data.lost_reason}"
    if data.comment:
        txt += f" — {data.comment}"
    _activity(db, lead, user, "stage", txt)
    db.commit()
    db.refresh(lead)
    return _detail(lead)


@router.post("/{lid}/activities", response_model=LeadDetail)
def add_activity(lid: int, data: ActivityCreate, user: m.User = Depends(director), db: Session = Depends(get_db)):
    lead = _get(db, lid)
    _activity(db, lead, user, data.kind, data.text)
    db.commit()
    db.refresh(lead)
    return _detail(lead)


def _estimates(db: Session, lid: int) -> list[m.Estimate]:
    return db.scalars(select(m.Estimate).where(m.Estimate.lead_id == lid)
                      .order_by(m.Estimate.updated_at.desc(), m.Estimate.id.desc())).all()


@router.get("/{lid}/autofill")
def autofill(lid: int, _: m.User = Depends(director), db: Session = Depends(get_db)):
    """Что подставить из расчётов заявки: КП (для «Смета отправлена») и договор (для создания объекта).
    КП — расчёт, по которому отправлена ссылка, иначе последний; договор — расчёт с заполненным договором, иначе КП."""
    from .calc import offer_info
    from .contracts import contract_info
    _get(db, lid)
    ests = _estimates(db, lid)
    if not ests:
        return {"offer": None, "contract": None}
    kp = next((e for e in ests if e.share_token), ests[0])
    con = next((e for e in ests if e.contract), kp)
    return {"offer": offer_info(kp), "contract": contract_info(db, con)}


@router.post("/{lid}/convert", response_model=ObjectOut)
def convert(lid: int, data: LeadConvert, user: m.User = Depends(director), db: Session = Depends(get_db)):
    """Договор подписан: заявка превращается в объект, документы переезжают."""
    lead = _get(db, lid)
    if lead.object_id:
        raise HTTPException(400, "Объект уже создан")
    from .objects import _crew_for
    foreman_id = data.foreman_id
    crew_id = _crew_for(db, foreman_id, data.crew_id)
    est = None
    if data.estimate_id:
        est = db.get(m.Estimate, data.estimate_id)
        if not est or est.lead_id != lead.id:
            raise HTTPException(400, "Расчёт не относится к этой заявке")
    obj = m.WorkObject(
        client_name=(data.client_name or "").strip() or lead.name, phone=(data.phone or "").strip() or lead.phone,
        address=(data.address or "").strip() or lead.address, area_m2=data.area_m2 or lead.area_m2,
        tariff=data.tariff or lead.tariff, source=lead.source, foreman_id=foreman_id, crew_id=crew_id, salary_foreman_id=foreman_id,
        start_date=data.start_date, end_date=data.end_date, works_sum=data.works_sum, materials_client_sum=data.materials_client_sum,
        contract_number=data.contract_number, note=lead.note,
    )
    if est and est.contract:
        from .contracts import has_package, save_package
        if not has_package(db, est):
            save_package(db, est, user)
            db.flush()
            db.refresh(lead)
    db.add(obj)
    db.flush()
    from .objects import sync_primary_crew
    obj.crew_id = None
    sync_primary_crew(db, obj, crew_id)
    db.add(m.ObjectStageLog(object_id=obj.id, stage="contract", user_id=user.id))
    for doc in lead.documents:
        doc.object_id = obj.id
    lead.stage = "won"
    lead.won_at = date.today()
    lead.object_id = obj.id
    _activity(db, lead, user, "stage", f"Договор подписан, создан объект № {obj.id}")
    db.commit()
    db.refresh(obj)
    return object_out(db, obj, full=True)
