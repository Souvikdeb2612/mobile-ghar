"""Runs tally-check.ps1 against a fake Tally. All names and figures are made up. Needs PowerShell, so it runs in CI on Windows."""
import os
import re
import shutil
import subprocess
import threading
import unittest
import xml.etree.ElementTree as ET
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPT = Path(__file__).with_name("tally-check.ps1")
SHELL = os.environ.get("POWERSHELL") or shutil.which("powershell") or shutil.which("pwsh")
COMPANY = "A & B <Test> Shop"

STOCK = [  # name, group, quantity, value, tracked by batch
    ("Vivo Y19 (4/64GB)", "Vivo", " 5 Nos.", "-50000.00", "Yes"),
    ("Vivo T3 (8/128GB)", "Vivo", "-2 Nos.", "20000.00", "Yes"),
    ("SM-A176B (6/128GB)", "Samsung", " 1,003 Nos.", "-1500000.50", "Yes"),
    ("Back cover", "Covers", " 40 Pcs", "-2000.00", "No"),
    ("Old model", "Vivo", "", "", "Yes"),
    ("Mixed units", "Covers", " 2 Box 5 Pcs", "-100.00", "No"),
]
SUPPLIERS = [  # name, balance now, balance 30 days ago, bill by bill
    ("Test Distributor", "125000.00", "90000.00", "Yes"),
    ("Second Supplier", "50000.00", "50000.00", "Yes"),
    ("Advance Supplier", "-30000.00", "0.00", "No"),
    ("Quiet Supplier", "", "", "No"),
]
BILLS = [("P/1", "Test Distributor", "100000.00"), ("P/2", "Test Distributor", "25000.00"), ("P/3", "Second Supplier", "45000.00")]


def row(tag, name, company=COMPANY, **fields):
    node = ET.Element(tag, NAME=name)
    for key, text in {**fields, "MGCOMPANY": company}.items():
        ET.SubElement(node, key, TYPE="String").text = text
    return ET.tostring(node, encoding="unicode")


class FakeTally(ThreadingHTTPServer):
    def __init__(self, companies=(COMPANY,), refuse=(), answer_as=COMPANY, encoding="utf-8", bill_type="Bill"):
        super().__init__(("127.0.0.1", 0), Handler)
        self.companies, self.refuse, self.answer_as, self.encoding = companies, refuse, answer_as, encoding
        self.bill_type = bill_type
        self.requests = []

    def rows(self, request):
        kind = request.findtext(".//ID")
        if kind == "MGLoadedCompanies":
            return [f'<COMPANY NAME="{ET.tostring(ET.Element("x", n=c), encoding="unicode")[6:-4]}"/>' for c in self.companies]
        today = request.findtext(".//SVTODATE") == f"{date.today():%Y%m%d}"
        if kind == "MGCheckStock":
            return [row("STOCKITEM", n, self.answer_as, PARENT=g, CLOSINGBALANCE=q, CLOSINGVALUE=v, ISBATCHWISEON=b) for n, g, q, v, b in STOCK]
        if kind == "MGCheckSuppliers":
            return [row("LEDGER", n, PARENT="Sundry Creditors", CLOSINGBALANCE=now if today else before, ISBILLWISEON=b)
                    for n, now, before, b in SUPPLIERS]
        if kind == "MGCheckBills" and request.findtext(".//COLLECTION/TYPE") != self.bill_type:
            return []
        if kind == "MGCheckBills":
            return [row("BILL", n, PARENT=s, CLOSINGBALANCE=b, BILLDATE="1-Dec-26") for n, s, b in BILLS]
        purchase = "$$IsPurchase:" in request.findtext(".//SYSTEM")
        parties = ["Test Distributor", "Cash Seller"] if purchase else ["Test Distributor", "Shop Rent"]
        return [row("VOUCHER", "", PARTYLEDGERNAME=p, ISCANCELLED="No") for p in parties] + \
               [row("VOUCHER", "", PARTYLEDGERNAME="Cancelled Party", ISCANCELLED="Yes")]


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        text = self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8")
        request = ET.fromstring(text)
        self.server.requests.append(request)
        if request.findtext(".//ID") in self.server.refuse:
            body = "<ENVELOPE><HEADER><STATUS>0</STATUS></HEADER><BODY><DATA><LINEERROR>Bad formula</LINEERROR></DATA></BODY></ENVELOPE>"
        else:
            body = ("<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>" + "".join(self.server.rows(request))
                    + "</COLLECTION><NOTE>&#4; Not Applicable\x04</NOTE></DATA></BODY></ENVELOPE>")
        data = body.encode(self.server.encoding)
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class ScriptText(unittest.TestCase):
    def test_reads_only_and_keeps_nothing(self):
        text = SCRIPT.read_text(encoding="ascii")  # Windows PowerShell 5.1 misreads anything else
        self.assertEqual(re.findall(r"<TALLYREQUEST>(.*?)</TALLYREQUEST>", text), ["Export"])
        self.assertEqual(set(re.findall(r"https?://[^/\"]+", text)), {"http://127.0.0.1:$Port"})
        for word in ("Out-File", "Set-Content", "Add-Content", "Start-Transcript", "WriteAllText", "Invoke-WebRequest", "Invoke-Expression"):
            self.assertNotIn(word, text)


@unittest.skipUnless(SHELL, "PowerShell isn't installed")
class CheckScript(unittest.TestCase):
    def run_check(self, answers, **options):
        server = FakeTally(**options)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            done = subprocess.run(
                [SHELL, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT), "-Port", str(server.server_address[1])],
                input="\n".join(answers) + "\n" * 20, capture_output=True, text=True, timeout=60)
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(done.stderr.strip(), "")
        for request in server.requests:
            self.assertEqual(request.findtext(".//TALLYREQUEST"), "Export")
            if request.findtext(".//ID") != "MGLoadedCompanies":
                self.assertEqual(request.findtext(".//SVCURRENTCOMPANY"), COMPANY)
        screen, _, rest = done.stdout.partition("COPY FROM HERE")
        return done, screen, rest

    # Stock total; models and brand, each with an answer; supplier total; suppliers; the two last questions.
    ANSWERS = ["y", "y19", "y", "a176", "n", "", "vivo", "y", "y", "distributor", "y", "advance", "y", "nobody", "y", "n"]

    def test_full_run(self):
        for encoding in ("utf-8", "utf-16"):
            with self.subTest(encoding=encoding):
                done, screen, report = self.run_check(self.ANSWERS, encoding=encoding)
                self.assertEqual(done.returncode, 0)
                self.assertNotIn("FAILED", report)
                for line in (
                    "Stock: 6 items, 4 with stock, 1 below zero, 1 not readable.",
                    "Items with stock tracked by batch or IMEI: 3 of 4",
                    "Whole stock value matches Stock Summary, ignoring a minus sign: yes",
                    "Model 1 pieces match Stock Summary: yes",
                    "Model 2 pieces match Stock Summary: NO",
                    "One brand pieces match Stock Summary: yes",
                    "Suppliers: 4 ledgers, 2 owed, 1 with an advance, 0 not readable.",
                    "Bill-by-bill balances on: 2 of 4 suppliers.",
                    "Supplier 1 (owed) matches its ledger: yes",
                    "Supplier 2 (has an advance) matches its ledger: yes",
                    "Supplier 3: not found under Sundry Creditors",
                    "Balance date: 2 of 4 balances differ from 30 days ago",
                    "Unpaid bills: 3 sent as type Bill, 3 with a balance.",
                    "have a date: 3, a due date: 0, a credit period: 0",
                    "Suppliers whose bills add up to their balance: 1. Don't add up: 1",
                    "Purchase vouchers: 2. Suppliers on them outside Sundry Creditors: 1.",
                    "Payment vouchers: 2, of which 1 to 1 suppliers. Suppliers owed with no payment voucher: 1 of 2.",
                    "Every supplier payment is entered in Tally (ask the owner): yes",
                    "Tally froze or billing was held up: NO",
                ):
                    self.assertIn(line, report)
                self.assertIn("Total: 3 pieces in 2 items", screen)
                self.assertRegex(screen, r"Test Distributor +Shop owes Rs 1,25,000\.00")
                self.assertRegex(screen, r"Advance Supplier +Advance Rs 30,000\.00")
                self.assertIn("Owed less advances: Rs 1,45,000.00", screen)

    def test_report_has_no_names_or_amounts(self):
        _, _, report = self.run_check(self.ANSWERS)
        names = [COMPANY, "Cash Seller", "Shop Rent"] + [s[0] for s in STOCK] + [s[0] for s in SUPPLIERS] + [b[0] for b in BILLS]
        for name in names:
            self.assertNotIn(name, report)
        for figure in ("125000", "1,25,000", "50000", "1500000", "30000", "1,003"):
            self.assertNotIn(figure, report)

    def test_refused_part_does_not_stop_the_rest(self):
        done, _, report = self.run_check([], refuse=("MGCheckStock", "MGCheckBills"))
        self.assertEqual(done.returncode, 0)
        self.assertIn("Stock: FAILED. Tally refused the request.", report)
        self.assertIn("Unpaid bills: FAILED. Tally refused the request.", report)
        self.assertIn("Suppliers: 4 ledgers", report)
        self.assertIn("Sundry Creditors total matches: not checked", report)
        self.assertNotIn("Bad formula", report)

    def test_other_bill_type_name(self):
        self.assertIn("Unpaid bills: 3 sent as type Bills,", self.run_check([], bill_type="Bills")[2])
        self.assertIn("Unpaid bills: 0 sent as type Bill,", self.run_check([], bill_type="Neither")[2])

    def test_tally_closed(self):
        with FakeTally() as server:
            port = server.server_address[1]  # nothing listens here once it closes
        done = subprocess.run([SHELL, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT), "-Port", str(port)],
                              input="\n", capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 1)
        self.assertIn("Open the company in TallyPrime", done.stdout)

    def test_wrong_company_is_refused(self):
        _, screen, report = self.run_check([], answer_as="Another Shop")
        self.assertIn("Stock: FAILED. Tally answered for a different company.", report)
        self.assertNotIn("Vivo", screen)

    def test_choosing_between_companies(self):
        _, screen, report = self.run_check(["9", "2"], companies=("Other Shop", COMPANY))
        self.assertIn("Checking: " + COMPANY, screen)
        self.assertIn("Companies open: 2", report)

    def test_no_company_open(self):
        done, screen, report = self.run_check([], companies=())
        self.assertEqual((done.returncode, report), (1, ""))
        self.assertIn("No company is open in TallyPrime.", screen)


if __name__ == "__main__":
    unittest.main()
