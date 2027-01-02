"""One-way TallyPrime XML export. Never write raw customer data to disk."""
import http.client
import json
import re
import time
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from xml.sax.saxutils import escape

HOST = "mobileghar.aestheria.xyz"
PATH = "/api/tally/sync"
DAY = timedelta(days=1)
MAX_JOURNAL_LINES = 100


class Problem(Exception):
    """Only fixed, safe-to-display messages belong here."""


def request(connection, method, path, body, headers, limit):
    try:
        connection.request(method, path, body, headers)
        response = connection.getresponse()
        data = response.read(limit + 1)
        if len(data) > limit:
            raise Problem("Response too large. Contact the developer.")
        if response.status == 401:
            raise Problem("Key rejected. Replace it in Imports → Tally sync.")
        if response.status != 200:
            raise Problem(f"HTTP {response.status} from {connection.host}. Check connection and configuration.")
        return data
    except (OSError, http.client.HTTPException) as exc:
        if connection.host == "127.0.0.1":
            raise Problem("Open TallyPrime and enable the local HTTP server on port 9000.") from exc
        raise Problem("Dashboard unavailable. Check internet and Windows clock.") from exc
    finally:
        connection.close()


def dashboard(key, payload=None):
    headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
    data = request(http.client.HTTPSConnection(HOST, timeout=45), "GET" if body is None else "POST",
                   PATH, body, headers, 16384)
    try:
        return json.loads(data)
    except ValueError as exc:
        raise Problem("Unexpected dashboard response. Check the deployed version.") from exc


KINDS = {
    "credits": ("MGCreditNotes", "IsCreditNote"),
    # collection name, voucher type test
    "sales": ("MGSales", "IsSales"),
    "purchases": ("MGPurchases", "IsPurchase"),
    "payments": ("MGPayments", "IsPayment"),
    "journals": ("MGJournals", "IsJournal"),
}


def export_xml(company=None, first=None, last=None, kind="sales"):
    options = ""
    if company is None:
        name = "MGLoadedCompanies"
        fields = "<TYPE>Company</TYPE><NATIVEMETHOD>Name</NATIVEMETHOD>"
        formula = ""
    elif kind == "creditors":
        name = "MGCreditors"
        options = f"""<SVCURRENTCOMPANY>{escape(company)}</SVCURRENTCOMPANY>
<SVFROMDATE TYPE="Date">{first:%Y%m%d}</SVFROMDATE><SVTODATE TYPE="Date">{last:%Y%m%d}</SVTODATE>"""
        fields = """<TYPE>Ledger</TYPE><NATIVEMETHOD>Name, ClosingBalance</NATIVEMETHOD>
<COMPUTE>MGCompany : ##SVCurrentCompany</COMPUTE><COMPUTE>MGDebit : $$IsDr:$ClosingBalance</COMPUTE>
<FILTER>MGCreditorOnly</FILTER>"""
        formula = '<SYSTEM TYPE="Formulae" NAME="MGCreditorOnly">$$IsLedOfGrp:$Name:$$GroupSundryCreditors</SYSTEM>'
    elif kind == "stock":
        name, formula = "MGStock", ""
        options = f"""<SVCURRENTCOMPANY>{escape(company)}</SVCURRENTCOMPANY>
<SVFROMDATE TYPE="Date">{first:%Y%m%d}</SVFROMDATE><SVTODATE TYPE="Date">{last:%Y%m%d}</SVTODATE>"""
        fields = """<TYPE>StockItem</TYPE><NATIVEMETHOD>Name, Parent, BaseUnits, ClosingBalance, ClosingValue</NATIVEMETHOD>
<COMPUTE>MGCompany : ##SVCurrentCompany</COMPUTE>"""
    else:
        name, method = KINDS[kind]
        options = f"""<SVCURRENTCOMPANY>{escape(company)}</SVCURRENTCOMPANY>
<SVFROMDATE TYPE="Date">{first:%Y%m%d}</SVFROMDATE><SVTODATE TYPE="Date">{last:%Y%m%d}</SVTODATE>"""
        fields = """<TYPE>Voucher</TYPE>
<NATIVEMETHOD>*, AllInventoryEntries.*, InventoryEntries.*, AllLedgerEntries.*, LedgerEntries.*</NATIVEMETHOD>
<NATIVEMETHOD>AllInventoryEntries.BatchAllocations.*, InventoryEntries.BatchAllocations.*</NATIVEMETHOD>
<COMPUTE>MGCompany : ##SVCurrentCompany</COMPUTE><FILTER>MGVoucherFilter</FILTER>"""
        if kind == "payments":
            fields = """<TYPE>Voucher</TYPE>
<NATIVEMETHOD>GUID, AlterID, Date, IsOptional, IsCancelled, AllLedgerEntries.LedgerName, AllLedgerEntries.Amount, AllLedgerEntries.IsDeemedPositive</NATIVEMETHOD>
<COMPUTE>MGCompany : ##SVCurrentCompany</COMPUTE><FILTER>MGVoucherFilter</FILTER>"""
        if kind == "purchases":
            fields += """
<NATIVEMETHOD>AllLedgerEntries.InventoryAllocations.*, LedgerEntries.InventoryAllocations.*</NATIVEMETHOD>
<NATIVEMETHOD>AllLedgerEntries.InventoryAllocations.BatchAllocations.*, LedgerEntries.InventoryAllocations.BatchAllocations.*</NATIVEMETHOD>"""
        if kind == "sales":
            fields += """
<COMPUTE>MGPartyIsDebtor : $$IsLedOfGrp:$PartyLedgerName:$$GroupSundryDebtors</COMPUTE>
<COMPUTE>MGPartyMobile : $LedgerMobile:Ledger:$PartyLedgerName</COMPUTE>
<COMPUTE>MGPartyCountry : $LedgerCountryISDCode:Ledger:$PartyLedgerName</COMPUTE>"""
        formula = f"""<SYSTEM TYPE="Formulae" NAME="MGVoucherFilter">$${method}:$VoucherTypeName AND NOT $IsOptional AND ($Date &gt;= ##SVFromDate) AND ($Date &lt;= ##SVToDate)</SYSTEM>"""
    return f"""<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>
<TYPE>Collection</TYPE><ID>{name}</ID></HEADER><BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>{options}</STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="{name}" ISMODIFY="No">{fields}</COLLECTION>
{formula}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>""".encode()


def collection(data):
    try:
        encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-16-le" if data.startswith(b"<\0") else "utf-8-sig"
        xml = data.decode(encoding)
        if re.search(r"<!DOCTYPE|<!ENTITY", xml, re.I):
            raise Problem("Unsupported XML declarations.")
        # Tally uses XML 1.0-invalid control characters, e.g. &#4; Not Applicable.
        xml = re.sub(r"&#(?:x[0-9a-f]+|[0-9]+);",
                     lambda m: "" if int(m[0][2:-1].lower().replace("x", "0x"), 16 if m[0][2].lower() == "x" else 10) < 32 else m[0],
                     xml, flags=re.I)
        root = ET.fromstring(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", xml))
    except (ET.ParseError, ValueError) as exc:
        raise Problem("Unreadable Tally XML. Check TallyPrime HTTP settings.") from exc
    result = root.find(".//COLLECTION")
    if result is None or root.findtext("./HEADER/STATUS", "").strip() == "0" or root.find(".//LINEERROR") is not None:
        raise Problem("Tally rejected export. Check company, permissions and TallyPrime version.")
    return result


def query(*args):
    return collection(request(http.client.HTTPConnection("127.0.0.1", 9000, timeout=60),
                              "POST", "/", export_xml(*args), {"Content-Type": "text/xml; charset=utf-8"}, 32 * 1024 * 1024))


def value(node, *names):
    for name in names:
        text = node.findtext(name, "").strip()
        if text:
            return text
    return ""


def check_company(company):
    names = {value(c, "NAME") or c.get("NAME", "").strip() for c in query().findall("COMPANY")}
    if company not in names:
        raise Problem("Open the exact company in TallyPrime. Check the spelling in Imports → Tally sync.")


def number(text, quantity=False):
    match = re.fullmatch(r"([+-]?\d+(?:\.\d+)?)" + (r"(?:\s*[^\d.].*)?" if quantity else ""), text.replace(",", ""))
    if not match:
        return None
    n = float(match[1])
    return n if quantity else abs(n)


def item_from_xml(item):
    imeis = []
    for field in item.iter():
        tag = field.tag.split("}")[-1].upper()
        if tag in ("BATCHNAME", "BASICUSERDESCRIPTION", "SERIALNUMBER", "DESCRIPTION") or "IMEI" in tag:
            text = field.text or ""
            found = re.findall(r"(?<!\d)\d{14,17}(?!\d)", text)
            if not found:
                compact = re.sub(r"[\s.-]", "", text)
                found = re.findall(r"(?<!\d)\d{14,17}(?!\d)", compact)
            for serial in found:
                if serial not in imeis:
                    imeis.append(serial)
    return {"name": value(item, "STOCKITEMNAME"), "quantity": number(value(item, "BILLEDQTY", "ACTUALQTY"), True),
            "value": number(value(item, "AMOUNT")), "imeis": imeis}


def voucher_rows(result, company, first, last):
    for v in result:
        if v.tag != "VOUCHER":
            raise Problem("Unexpected data from Tally. Check the voucher export.")
        if value(v, "ISOPTIONAL").lower() in ("yes", "true", "1"):
            continue
        if value(v, "MGCOMPANY") not in ("", company):
            raise Problem("Wrong company returned. No data sent.")
        guid, revision, day = value(v, "GUID"), value(v, "ALTERID"), value(v, "DATE")
        if not guid or not revision.isdecimal() or not re.fullmatch(r"\d{8}", day):
            raise Problem("A voucher lacks GUID, ALTERID or date. Check Tally export permissions.")
        when = date(int(day[:4]), int(day[4:6]), int(day[6:]))
        if not first <= when <= last:
            raise Problem("Tally returned a date outside the requested range.")
        ledger = value(v, "PARTYLEDGERNAME", "PARTYNAME")
        entries = v.findall("ALLLEDGERENTRIES.LIST") or v.findall("LEDGERENTRIES.LIST")
        party = [e for e in entries if value(e, "LEDGERNAME") == ledger] if ledger else []
        if not party:
            party = [e for e in entries if value(e, "ISPARTYLEDGER").lower() == "yes"]
        gross = number(value(party[0], "AMOUNT")) if len(party) == 1 else None
        items = v.findall("ALLINVENTORYENTRIES.LIST") or v.findall("INVENTORYENTRIES.LIST")
        details = {
            "guid": guid, "revision": int(revision), "date": when.isoformat(),
            "cancelled": value(v, "ISCANCELLED").lower() in ("yes", "true", "1"),
            "gross": gross,
        }
        yield v, details, ledger, items


def read_sales(result, company, first, last):
    sales = []
    for v, details, ledger, items in voucher_rows(result, company, first, last):
        # Use the buyer's billing address for customer details, with Ship to as a fallback.
        address = [node.text or "" for node in v.findall("ADDRESS.LIST/ADDRESS")]
        if not any(line.strip() for line in address):
            address = [node.text or "" for node in v.findall("BASICBUYERADDRESS.LIST/BASICBUYERADDRESS")]
        lines = [value(v, "PARTYMOBILE", "BASICBUYERMOBILE", "BUYERMOBILE")] + address
        buyer = value(v, "BASICBUYERNAME", "BUYERNAME", "PARTYMAILINGNAME")
        if buyer.casefold() == ledger.casefold():
            buyer = ""  # importer falls back to personal ledgers, never Cash or a bank
        sale = {
            **details, "billNo": value(v, "VOUCHERNUMBER"), "buyer": buyer,
            "ledger": ledger, "address": "\n".join(filter(None, lines)), "narration": value(v, "NARRATION"),
            "items": [item_from_xml(item) for item in items],
        }
        # Keep ledger contact details separate from the voucher's own address.
        party_mobile = value(v, "MGPARTYMOBILE")
        party_country = value(v, "MGPARTYCOUNTRY")
        if (not sale["cancelled"] and party_mobile and len(party_mobile) <= 64
                and party_country in ("", "+91", "91")
                and value(v, "MGPARTYISDEBTOR").lower() in ("yes", "true", "1")):
            sale["partyMobile"] = party_mobile
            sale["partyIsDebtor"] = True
        sales.append(sale)
    return sales


def supplier_item(item):
    row = item_from_xml(item)
    if row["quantity"] is not None:
        row["quantity"] = abs(row["quantity"])
    row["rate"] = number(value(item, "RATE"), True)
    if row["rate"] is not None:
        row["rate"] = abs(row["rate"])
    return row


def supplier_lines(voucher):
    """Pick one representation of stock. A blank XML list can mask another view."""
    def has_data(node):
        # Do not discard malformed values, batch evidence, or a partial stock line.
        return any(value(node, field) for field in ("STOCKITEMNAME", "BILLEDQTY", "ACTUALQTY", "AMOUNT", "RATE")) \
            or any(value(batch, "BATCHNAME", "AMOUNT", "BILLEDQTY", "ACTUALQTY")
                   for batch in node.findall("BATCHALLOCATIONS.LIST")) \
            or bool(item_from_xml(node)["imeis"])

    # A voucher may expose the very same lines under both the voucher and its ledgers.
    # Never concatenate these lists, or use the ledger amount as an inventory value.
    for path in ("ALLINVENTORYENTRIES.LIST", "INVENTORYENTRIES.LIST",
                 "ALLLEDGERENTRIES.LIST/INVENTORYALLOCATIONS.LIST",
                 "LEDGERENTRIES.LIST/INVENTORYALLOCATIONS.LIST"):
        rows = [node for node in voucher.findall(path) if has_data(node)]
        if rows:
            return [supplier_item(node) for node in rows]
    return []


def read_supplier_purchases(result, company, first, last):
    return [
        {**details, "voucherNo": value(v, "VOUCHERNUMBER"),
         "supplierReference": value(v, "REFERENCE"), "supplier": ledger,
         "items": supplier_lines(v)}
        for v, details, ledger, _items in voucher_rows(result, company, first, last)
    ]


def journal_entry(entry):
    """One ledger line: Tally marks debits ISDEEMEDPOSITIVE=Yes and exports their AMOUNT as negative."""
    raw = value(entry, "AMOUNT")
    signed = number(raw, True)
    deemed = value(entry, "ISDEEMEDPOSITIVE").lower()
    debit = deemed in ("yes", "true", "1") if deemed in ("yes", "no", "true", "false", "1", "0") \
        else signed is not None and signed < 0
    return {"ledger": value(entry, "LEDGERNAME")[:300], "debit": debit, "amount": number(raw)}


def read_journals(result, company, first, last):
    journals = []
    for v, details, _ledger, _items in voucher_rows(result, company, first, last):
        entries = v.findall("ALLLEDGERENTRIES.LIST") or v.findall("LEDGERENTRIES.LIST")
        if len(entries) > MAX_JOURNAL_LINES:
            continue  # bulk adjustments, never a customer's payment
        journals.append({
            "guid": details["guid"], "revision": details["revision"], "date": details["date"],
            "cancelled": details["cancelled"], "voucherNo": value(v, "VOUCHERNUMBER"),
            "narration": value(v, "NARRATION")[:2000], "entries": [journal_entry(e) for e in entries],
        })
    return journals


def send_vouchers(key, company, field, vouchers, size):
    # Empty responses still prove the PC could reach Tally and the dashboard.
    for offset in range(0, max(1, len(vouchers)), size):
        rows = vouchers[offset:offset + size]
        result = dashboard(key, {"company": company, field: rows})
        if sum(result.get(k, -1) for k in ("saved", "cancelled", "review", "unchanged")) != len(rows):
            raise Problem("Incomplete acknowledgement. Will retry.")


def send_range(key, company, first, last):
    sales = read_sales(query(company, first, last), company, first, last)
    send_vouchers(key, company, "sales", sales, 20)


def send_purchase_range(key, company, first, last):
    purchases = read_supplier_purchases(query(company, first, last, "purchases"), company, first, last)
    send_vouchers(key, company, "supplierPurchases", purchases, 3)


def send_journal_range(key, company, first, last):
    journals = read_journals(query(company, first, last, "journals"), company, first, last)
    send_vouchers(key, company, "journals", journals, 20)


def sync_dates(key, company, start, today, progress, checkpoint, send):
    # Current business first. Re-read yesterday too, then catch up after outages.
    recent = max(start, today - DAY)
    send(key, company, recent, today)
    cursor = max(start, date.fromisoformat(progress.get("next", start.isoformat())))
    for _ in range(7):
        if cursor >= recent:
            break
        send(key, company, cursor, cursor)
        cursor += DAY
        progress["next"] = cursor.isoformat()
        checkpoint()
    if cursor >= recent and start < recent:
        # Rotate older days for corrections. Missing invoices never imply cancellation.
        older = date.fromisoformat(progress.get("recheck", start.isoformat()))
        if not start <= older < recent:
            older = start
        send(key, company, older, older)
        progress["recheck"] = (older + DAY).isoformat()
        checkpoint()
    return cursor < recent


class StockIssue(Problem):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def stock_rows(nodes, company, single=False):
    items, seen = [], set()
    for node in nodes.findall("STOCKITEM"):
        name = value(node, "NAME") or node.get("NAME", "").strip()
        identity = value(node, "MGCOMPANY")
        if (identity and identity != company) or (not identity and not single):
            raise StockIssue("company", "Check the company in Tally. Open only the paired company.")
        if not name or name in seen:
            raise StockIssue("names", "Check stock item names.")
        seen.add(name)
        raw = value(node, "CLOSINGBALANCE")
        match = re.fullmatch(r"([+-]?\d+(?:\.\d+)?)(?:\s*([^\d\s][^\d]*))?", (raw or "0").replace(",", ""))
        total = value(node, "CLOSINGVALUE")
        if not match or (total and number(total) is None):
            raise StockIssue("units", "Unreadable closing stock. Check Tally units.")
        qty = float(match[1])
        if qty or (total and number(total)):
            # Tally commonly represents inventory assets as debits.
            items.append({"name": name, "group": value(node, "PARENT"),
                          "unit": value(node, "BASEUNITS") or match[2] or "",
                          "qty": qty, "value": number(total) if total else None})
    if not seen or not any(n.find("CLOSINGBALANCE") is not None for n in nodes.findall("STOCKITEM")):
        raise StockIssue("empty", "No stock balances returned. Previous stock retained.")
    return items


def sync_stock(key, company, today):
    # A stock collection reports the closing position at the end of the requested day.
    nodes = query(company, today, today, "stock")
    single = False
    if any(not value(n, "MGCOMPANY") for n in nodes.findall("STOCKITEM")):
        loaded = query().findall("COMPANY")
        single = len(loaded) == 1 and (value(loaded[0], "NAME") or loaded[0].get("NAME", "").strip()) == company
    stock = stock_rows(nodes, company, single)
    try:
        result = dashboard(key, {"company": company, "stock": stock, "asOf": today.isoformat()})
    except Problem as exc:
        raise StockIssue("upload", "Stock upload failed. Check dashboard connection.") from exc
    if result.get("items") != len(stock):
        raise StockIssue("upload", "Stock sync incomplete.")
    return len(stock)


def stock_attempt(key, company, today):
    try:
        return sync_stock(key, company, today)
    except Problem as exc:
        try:
            dashboard(key, {"company": company, "stockIssue": getattr(exc, "code", "export")})
        except Problem:
            pass
        raise


def stock_only(key):
    # Run from the open application even when a different worker holds runner.lock.
    config = dashboard(key)
    company = config["company"]
    if config.get("stockBalances") is not True:
        raise Problem("Dashboard does not support stock sync.")
    check_company(company)
    return stock_attempt(key, company, date.fromisoformat(config["today"]))


def sync(key, progress, checkpoint):
    config = dashboard(key)
    company = config["company"]
    check_company(company)
    start, today = (date.fromisoformat(config[k]) for k in ("startDate", "today"))
    if config.get("audit"):
        try:
            audit_range(key, company, config["audit"])
        except (Problem, ValueError, OverflowError) as exc:
            try:
                dashboard(key, {"company":company,"auditId":config["audit"]["id"],
                                "failure":str(exc)[:180] if isinstance(exc, Problem) else "Invalid date or amount"})
            except Problem:
                pass
    stock_error = None
    if config.get("stockBalances") is True:
        try:
            stock_attempt(key, company, today)
        except Problem as exc:
            stock_error = exc
    catching_up = sync_dates(key, company, start, today, progress, lambda: checkpoint(progress), send_range)
    if config.get("purchaseVouchers") is True:
        purchase_progress = progress.setdefault("purchases", {})
        try:
            purchase_pending = sync_dates(key, company, start, today, purchase_progress,
                                          lambda: checkpoint(progress), send_purchase_range)
        except Problem as exc:
            raise Problem(f"Supplier purchases: {exc}") from exc
        catching_up = catching_up or purchase_pending
    if config.get("journalVouchers") is True:
        # Customer payments: the journal that settles a customer's ledger shows finance and cash.
        journal_progress = progress.setdefault("journals", {})
        try:
            journal_pending = sync_dates(key, company, start, today, journal_progress,
                                         lambda: checkpoint(progress), send_journal_range)
        except Problem as exc:
            raise Problem(f"Payment journals: {exc}") from exc
        catching_up = catching_up or journal_pending
    # Bound the full-year payment read to once per hour per company.
    elapsed = time.time() - progress.get("lastPosition", 0)
    if config.get("supplierPosition") and not stock_error and (
            progress.get("positionDay") != today.isoformat() or elapsed >= 3600 or elapsed < 0):
        try:
            sync_position(key, company, today)
            progress["lastPosition"] = time.time()
            progress["positionDay"] = today.isoformat()
            checkpoint(progress)
        except (Problem, ValueError, OverflowError):
            return "Bills connected. Supplier balances unavailable. Check Tally export."
    if stock_error:
        return f"Bills connected. Stock: {stock_error}"
    return ("Connected. Catching up on older bills." if catching_up
            else "Connected. See Imports → Tally sync for results.")


def creditor_rows(nodes, company):
    rows = {}
    for ledger in nodes.findall("LEDGER"):
        name = value(ledger, "NAME") or ledger.get("NAME", "").strip()
        if not name or name in rows or value(ledger, "MGCOMPANY") != company:
            raise Problem("Check supplier company and names.")
        raw = value(ledger, "CLOSINGBALANCE")
        amount = number(raw)
        dr = value(ledger, "MGDEBIT").lower()
        if amount is None or dr not in ("yes", "true", "1", "no", "false", "0"):
            continue
        debit = dr in ("yes", "true", "1")
        rows[name] = {"name": name, "due": round(amount*100) * (-1 if debit else 1), "paid": None}
    if not rows:
        raise Problem("No creditor balances available.")
    return rows


def payment_totals(nodes, company, first, today, creditors):
    totals, seen = {}, set()
    for v, detail, _, _items in voucher_rows(nodes, company, first, today):
        if value(v, "MGCOMPANY") != company or detail["guid"] in seen:
            raise Problem("Check payment voucher identity.")
        seen.add(detail["guid"])
        if detail["cancelled"]:
            continue
        lines = v.findall("ALLLEDGERENTRIES.LIST") or v.findall("LEDGERENTRIES.LIST")
        if not lines:
            raise Problem("Missing payment entries.")
        for line in lines:
            ledger = value(line, "LEDGERNAME")
            amount = number(value(line, "AMOUNT"))
            if not ledger or amount is None:
                raise Problem("Incomplete payment voucher.")
            if ledger in creditors and journal_entry(line)["debit"]:
                totals[ledger] = totals.get(ledger, 0) + round(amount*100)
    return totals


def sync_position(key, company, today):
    first = date(today.year - int(today.month < 4), 4, 1)
    rows = creditor_rows(query(company, first, today, "creditors"), company)
    try:
        totals = payment_totals(query(company, first, today, "payments"), company, first, today, rows)
        for name, row in rows.items():
            row["paid"] = totals.get(name, 0)
    except Problem:
        pass  # retain independently verified closing balances
    dashboard(key, {"company": company, "supplierPosition": list(rows.values()), "asOf": today.isoformat()})

def audit_range(key, company, job):
    # One bounded chunk per cycle. Advance only after all four collections were acknowledged.
    first,last = (date.fromisoformat(job[k]) for k in ("first","last"))
    if first > last or (last-first).days > 13:
        raise Problem("Invalid audit dates")
    base = {"company":company,"auditId":job["id"],"first":job["first"],"last":job["last"]}
    counts = {}
    for kind in ("sales","purchases","journals","credits"):
        result = query(company,first,last,kind)
        if kind == "sales":
            rows = read_sales(result,company,first,last)
        elif kind == "purchases":
            rows = read_supplier_purchases(result,company,first,last)
        elif kind == "journals":
            rows = read_journals(result,company,first,last)
            if len(rows)!=sum(1 for _ in voucher_rows(result,company,first,last)):
                raise Problem("Oversized journal needs review")
        else:
            rows = []
        if kind in ("sales","credits"):
            for i,(v,details,ledger,items) in enumerate(voucher_rows(result,company,first,last)):
                if kind=="credits":
                    rows.append({**details,"voucherNo":value(v,"VOUCHERNUMBER"),"reference":value(v,"REFERENCE"),
                                 "items":[item_from_xml(item) for item in items]})
                entries=v.findall("ALLLEDGERENTRIES.LIST") or v.findall("LEDGERENTRIES.LIST")
                rows[i]["auditLines"]=[journal_entry(e) for e in entries]
                rows[i]["effectiveDate"]=value(v,"EFFECTIVEDATE")
        counts[kind]=len(rows)
        for i in range(0,len(rows),10):
            part=rows[i:i+10]
            if dashboard(key,{**base,"kind":kind,"rows":part}).get("received")!=len(part):
                raise Problem("Incomplete audit batch")
    if not dashboard(key,{**base,"counts":counts}).get("complete"):
        raise Problem("Audit counts did not reconcile")
