"""Create the fictional Meridian Health questionnaire and Atlas Labs evidence."""

from base64 import b64encode
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side


COMPANY = "Atlas Labs"
CUSTOMER = "Meridian Health"
TITLE = "Vendor Risk Assessment"

CONTROLS = [
    ("Encryption at rest", "How is customer data encrypted at rest?",
     "Customer data is encrypted at rest using AES-256. Encryption keys are rotated annually."),
    ("Data retention", "How long is customer data retained after account closure?",
     "Customer data is deleted within 30 days after account closure."),
    ("Authentication", "Is multi-factor authentication required for employees?",
     "Multi-factor authentication (MFA) is required for all employees."),
    ("Independent audit", "Do you have a current SOC 2 Type II report?",
     "Nimbus Hosting maintains a SOC 2 Type II report for its cloud infrastructure."),
    ("Access reviews", "How often do you review employee access?",
     "Employee access rights are reviewed quarterly by the security team."),
    ("Encryption in transit", "What encryption protects data in transit?",
     "Data in transit is encrypted using TLS 1.3."),
    ("Backups", "How often are backups performed?",
     "Encrypted backups are performed daily and stored in a separate region."),
    ("Incident notification", "When are customers notified of a security incident?",
     "Customers are notified within 72 hours of a confirmed security incident."),
]

VARIANTS = (
    (TITLE, tuple(range(len(CONTROLS)))),
    ("Data Protection Review", (0, 1, 5, 6, 7)),
    ("Identity and Assurance Review", (2, 3, 4)),
)


def _style_sheet(sheet, widths, answer_sheet=False):
    sheet.sheet_view.showGridLines = False
    if answer_sheet:
        sheet.freeze_panes = "B2"
        sheet.auto_filter.ref = sheet.dimensions
    for column, width in widths.items():
        sheet.column_dimensions[column].width = width
    divider = Side(style="thin", color="DCE5EF")
    for row in sheet.iter_rows():
        header = row[0].row == 1
        sheet.row_dimensions[row[0].row].height = 28 if header else 38
        for cell in row:
            color = "173248" if header else "EAF4FA" if answer_sheet and cell.column == 3 else (
                "FFFFFF" if cell.row % 2 == 0 else "F5F8FB"
            )
            cell.fill = PatternFill("solid", fgColor=color)
            cell.font = Font(name="Calibri", size=11, color="FFFFFF" if header else "173248", bold=header)
            cell.alignment = Alignment(vertical="center", wrap_text=True, indent=1)
            cell.border = Border(bottom=divider)


def make_sample(variant=0):
    title, controls = VARIANTS[variant]
    book = Workbook()
    book.properties.title = title
    book.properties.creator = CUSTOMER
    security = book.active
    security.title = "Security"
    security.append(["Topic", "Question", "Answer"])
    for index in controls:
        topic, question, _ = CONTROLS[index]
        security.append([topic, question, None])
    _style_sheet(security, {"A": 27, "B": 70, "C": 76}, answer_sheet=True)

    instructions = book.create_sheet("Instructions")
    instructions.append(["Field", "Details"])
    instructions.append(["Questionnaire", title])
    instructions.append(["Customer", CUSTOMER])
    instructions.append(["Respondent", COMPANY])
    instructions.append(["Instructions", "Complete the Answer column on the Security worksheet."])
    _style_sheet(instructions, {"A": 26, "B": 72})

    sources = []
    for index, (topic, _, claim) in enumerate(CONTROLS, start=1):
        provider = topic == "Independent audit"
        sources.append({
            "id": f"sample-{index}",
            "title": "Nimbus Hosting audit summary" if provider else f"{topic} policy",
            "text": claim,
            "scope": "provider" if provider else "company",
            "entity": "Nimbus Hosting" if provider else COMPANY,
            "expires": "",
            "revision": 1,
        })

    output = BytesIO()
    book.save(output)
    return {"data": b64encode(output.getvalue()).decode("ascii"), "sources": sources,
            "title": title, "customer": CUSTOMER, "company": COMPANY}
