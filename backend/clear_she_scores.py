"""Remove SHE Score (EASE) data — scores and checklist answers.

The SHE Score checklist itself (topics and questions) is kept.

    python clear_she_scores.py                      # list what is stored, change nothing
    python clear_she_scores.py --delete             # delete ALL SHE Score data
    python clear_she_scores.py --delete UTPALAA     # delete one project's data only
"""
import sys

from sqlalchemy import func

import models
from database import SessionLocal

MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def main():
    args = sys.argv[1:]
    delete = "--delete" in args
    project = next((a for a in args if a != "--delete"), None)

    db = SessionLocal()
    try:
        E, R = models.EaseScoreEntry, models.EaseElementResponse
        scores = db.query(E.project_name, E.period_year, E.period_month,
                          func.max(E.overall_score)).group_by(E.project_name, E.period_year, E.period_month)
        answers = db.query(R.project_name, R.period_year, R.period_month,
                           func.count()).group_by(R.project_name, R.period_year, R.period_month)
        if project:
            scores = scores.filter(E.project_name == project)
            answers = answers.filter(R.project_name == project)

        print("SHE Scores stored:")
        for p, y, m, s in scores.order_by(E.project_name, E.period_year, E.period_month).all():
            print(f"  {p:<30} {MONTHS[m - 1]} {y}   score: {'-' if s is None else f'{s * 100:.0f}%' if s <= 1 else f'{s:.0f}%'}")
        print("Checklist answers stored:")
        for p, y, m, n in answers.order_by(R.project_name, R.period_year, R.period_month).all():
            print(f"  {p:<30} {MONTHS[m - 1]} {y}   {n} answers")

        if not delete:
            print("\nNothing changed. Add --delete to remove the data listed above.")
            return

        qe, qr = db.query(E), db.query(R)
        if project:
            qe, qr = qe.filter(E.project_name == project), qr.filter(R.project_name == project)
        n_scores = qe.delete(synchronize_session=False)
        n_answers = qr.delete(synchronize_session=False)
        db.commit()
        print(f"\nDeleted {n_scores} score rows and {n_answers} checklist answers.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
