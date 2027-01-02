from datetime import date
import sys
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET
import tally

DAY = date(2026, 11, 6)
XML = """<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>
<VOUCHER VCHTYPE="TAX INVOICE"><GUID>synthetic-guid</GUID><ALTERID>11</ALTERID>
<DATE>20261106</DATE><VOUCHERNUMBER>T/101</VOUCHERNUMBER><PARTYLEDGERNAME>Cash</PARTYLEDGERNAME>
<BASICBUYERNAME>Test Buyer</BASICBUYERNAME><BASICBUYERADDRESS.LIST>
<BASICBUYERADDRESS>Silchar, MOB-9000070001</BASICBUYERADDRESS></BASICBUYERADDRESS.LIST>
<LEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-18500.00</AMOUNT></LEDGERENTRIES.LIST>
<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Vivo Y19 (4/64GB)</STOCKITEMNAME>
<BILLEDQTY> 1 Nos.</BILLEDQTY><AMOUNT>15677.97</AMOUNT>
<BATCHALLOCATIONS.LIST><BATCHNAME>490154203237518</BATCHNAME></BATCHALLOCATIONS.LIST>
<BASICUSERDESCRIPTION.LIST><BASICUSERDESCRIPTION>IMEI 490154203237518</BASICUSERDESCRIPTION></BASICUSERDESCRIPTION.LIST>
</ALLINVENTORYENTRIES.LIST><NARRATION>&#4; Test</NARRATION></VOUCHER>
<VOUCHER><ISOPTIONAL>Yes</ISOPTIONAL></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>"""

# A customer's settlement as the shop records it: Dr Cash, UPI and the lender; Cr the customer's ledger.
JOURNAL = """<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>
<VOUCHER VCHTYPE="Journal"><GUID>synthetic-journal</GUID><ALTERID>21</ALTERID><DATE>20261106</DATE>
<VOUCHERNUMBER>J/901</VOUCHERNUMBER><NARRATION>Test phone 6+128</NARRATION>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-5000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>UPI Debtor</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-2000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>BAJAJ FINANCE LIMITED (DEBTOR)</LEDGERNAME><AMOUNT>-24000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>Test Customer</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>31000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
</VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>"""


class ConnectorTests(unittest.TestCase):
    def test_sale(self):
        for encoding in ("utf-8", "utf-16"):
            sales = tally.read_sales(tally.collection(XML.encode(encoding)), "Demo", DAY, DAY)
            self.assertEqual(len(sales), 1)
            self.assertEqual(sales[0]["gross"], 18500)
            self.assertEqual(sales[0]["items"][0]["imeis"], ["490154203237518"])
            self.assertEqual(sales[0]["items"][0]["quantity"], 1)
            self.assertIn("9000070001", sales[0]["address"])

    def test_bill_to_address_before_ship_to(self):
        both = XML.replace("<BASICBUYERADDRESS.LIST>", "<ADDRESS.LIST><ADDRESS>Camp Road</ADDRESS>"
                           "<ADDRESS>9000070002</ADDRESS></ADDRESS.LIST><BASICBUYERADDRESS.LIST>", 1) \
                  .replace("Silchar, MOB-9000070001", "School Road")
        sale = tally.read_sales(tally.collection(both.encode()), "Demo", DAY, DAY)[0]
        self.assertIn("9000070002", sale["address"])
        self.assertNotIn("School Road", sale["address"])

    def test_empty_bill_to_keeps_ship_to_fallback(self):
        empty = XML.replace("<BASICBUYERADDRESS.LIST>", "<ADDRESS.LIST><ADDRESS> </ADDRESS></ADDRESS.LIST>"
                            "<BASICBUYERADDRESS.LIST>", 1)
        sale = tally.read_sales(tally.collection(empty.encode()), "Demo", DAY, DAY)[0]
        self.assertIn("9000070001", sale["address"])

    def test_party_ledger_mobile_stays_separate_from_bill_address(self):
        for debtor, country in (("Yes", "+91"), ("No", "+91"), ("Yes", "+44")):
            with self.subTest(debtor=debtor, country=country):
                fields = (f"<MGPARTYISDEBTOR>{debtor}</MGPARTYISDEBTOR>"
                          f"<MGPARTYCOUNTRY>{country}</MGPARTYCOUNTRY>"
                          "<MGPARTYMOBILE>9000070002</MGPARTYMOBILE>")
                xml = XML.replace("</VOUCHER>", fields + "</VOUCHER>", 1)
                sale = tally.read_sales(tally.collection(xml.encode()), "Demo", DAY, DAY)[0]
                self.assertEqual(sale["address"], "Silchar, MOB-9000070001")
                if debtor == "Yes" and country == "+91":
                    self.assertEqual(sale["partyMobile"], "9000070002")
                    self.assertIs(sale["partyIsDebtor"], True)
                else:
                    self.assertNotIn("partyMobile", sale)
                    self.assertNotIn("partyIsDebtor", sale)

    def test_export_only_and_scoped(self):
        request = ET.fromstring(tally.export_xml("A & B <shop>", DAY, DAY))
        self.assertEqual(request.findtext(".//TALLYREQUEST"), "Export")
        self.assertEqual(request.findtext(".//SVCURRENTCOMPANY"), "A & B <shop>")
        self.assertIn("$$IsSales", request.findtext(".//SYSTEM"))
        self.assertEqual(request.findtext(".//SVFROMDATE"), "20261106")
        methods = [node.text for node in request.findall(".//COLLECTION/COMPUTE")]
        self.assertIn("MGPartyMobile : $LedgerMobile:Ledger:$PartyLedgerName", methods)
        self.assertIn("MGPartyIsDebtor : $$IsLedOfGrp:$PartyLedgerName:$$GroupSundryDebtors", methods)
        self.assertIn("MGPartyCountry : $LedgerCountryISDCode:Ledger:$PartyLedgerName", methods)

    def test_purchase_export_and_read_supplier_voucher(self):
        request = ET.fromstring(tally.export_xml("Demo", DAY, DAY, "purchases"))
        self.assertEqual(request.findtext(".//TALLYREQUEST"), "Export")
        self.assertEqual(request.findtext(".//ID"), "MGPurchases")
        self.assertIn("$$IsPurchase:$VoucherTypeName", request.findtext(".//SYSTEM"))
        self.assertNotIn("MGPartyMobile", tally.export_xml("Demo", DAY, DAY, "purchases").decode())
        xml = XML.replace("TAX INVOICE", "Purchase").replace("Cash", "Test Supplier")
        xml = xml.replace("<VOUCHERNUMBER>T/101</VOUCHERNUMBER>",
                          "<VOUCHERNUMBER>P/101</VOUCHERNUMBER><REFERENCE>SUP-101</REFERENCE>")
        xml = xml.replace(" 1 Nos.", "-2 Nos.").replace("<AMOUNT>15677.97</AMOUNT>",
                                                       "<RATE>7838.985/Nos.</RATE><AMOUNT>15677.97</AMOUNT>")
        row = tally.read_supplier_purchases(tally.collection(xml.encode()), "Demo", DAY, DAY)[0]
        self.assertEqual(row["supplier"], "Test Supplier")
        self.assertEqual(row["supplierReference"], "SUP-101")
        self.assertEqual(row["gross"], 18500)
        self.assertEqual(row["items"][0]["quantity"], 2)
        self.assertEqual(row["items"][0]["rate"], 7838.985)
        self.assertNotIn("buyer", row)
        self.assertNotIn("address", row)

    def test_blank_supplier_list_does_not_mask_allocated_stock(self):
        request = tally.export_xml("Demo", DAY, DAY, "purchases").decode()
        self.assertIn("AllLedgerEntries.InventoryAllocations.BatchAllocations.*", request)
        self.assertNotIn("InventoryAllocations", tally.export_xml("Demo", DAY, DAY).decode())
        for tag in ("LEDGERENTRIES.LIST", "ALLLEDGERENTRIES.LIST"):
            xml = XML.replace("LEDGERENTRIES.LIST", tag)
            start = xml.index("<ALLINVENTORYENTRIES.LIST>")
            end = xml.index("<NARRATION>")
            nested = xml[start:end].replace("ALLINVENTORYENTRIES", "INVENTORYALLOCATIONS")
            xml = xml[:start] + "<ALLINVENTORYENTRIES.LIST/>" + xml[end:]
            xml = xml.replace(f"</{tag}>", f"</{tag}><{tag}><LEDGERNAME>Stock</LEDGERNAME>"
                              f"<INVENTORYALLOCATIONS.LIST/>{nested}</{tag}>")
            purchase = tally.read_supplier_purchases(tally.collection(xml.encode()), "Demo", DAY, DAY)[0]
            self.assertEqual(purchase["gross"], 18500)
            self.assertEqual(purchase["items"], [{"name": "Vivo Y19 (4/64GB)", "quantity": 1,
                                                  "value": 15677.97, "rate": None, "imeis": ["490154203237518"]}])

    def test_supplier_alternate_views_are_not_added_or_used_to_replace_partial_lines(self):
        for primary in ("ALLINVENTORYENTRIES", "INVENTORYENTRIES"):
            v = ET.fromstring(f"""<VOUCHER>
                <ALLINVENTORYENTRIES.LIST/>
                <{primary}.LIST><STOCKITEMNAME>Phone</STOCKITEMNAME><BILLEDQTY>1</BILLEDQTY><AMOUNT>-10</AMOUNT></{primary}.LIST>
                <ALLLEDGERENTRIES.LIST><INVENTORYALLOCATIONS.LIST>
                 <STOCKITEMNAME>Phone</STOCKITEMNAME><BILLEDQTY>1</BILLEDQTY><AMOUNT>-10</AMOUNT>
                </INVENTORYALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
                </VOUCHER>""")
            self.assertEqual(len(tally.supplier_lines(v)), 1)
            v.find(f"{primary}.LIST[BILLEDQTY]/BILLEDQTY").text = "not readable"
            self.assertIsNone(tally.supplier_lines(v)[0]["quantity"])

    def test_supplier_without_stock_does_not_get_a_made_up_item_or_quantity(self):
        v = ET.fromstring("""<VOUCHER><ALLINVENTORYENTRIES.LIST/>
            <LEDGERENTRIES.LIST><LEDGERNAME>Expense</LEDGERNAME><AMOUNT>500</AMOUNT>
            <INVENTORYALLOCATIONS.LIST/></LEDGERENTRIES.LIST></VOUCHER>""")
        self.assertEqual(tally.supplier_lines(v), [])
        v.find("ALLINVENTORYENTRIES.LIST").append(ET.fromstring("<AMOUNT>-500</AMOUNT>"))
        self.assertEqual(tally.supplier_lines(v), [
            {"name": "", "quantity": None, "rate": None, "value": 500, "imeis": []}])

    def test_journal_export_and_read(self):
        request = ET.fromstring(tally.export_xml("Demo", DAY, DAY, "journals"))
        self.assertEqual(request.findtext(".//TALLYREQUEST"), "Export")
        self.assertEqual(request.findtext(".//ID"), "MGJournals")
        self.assertIn("$$IsJournal:$VoucherTypeName", request.findtext(".//SYSTEM"))
        self.assertNotIn("MGPartyMobile", tally.export_xml("Demo", DAY, DAY, "journals").decode())
        journal = tally.read_journals(tally.collection(JOURNAL.encode()), "Demo", DAY, DAY)[0]
        self.assertEqual(journal["voucherNo"], "J/901")
        self.assertEqual(journal["narration"], "Test phone 6+128")
        self.assertEqual(journal["entries"], [
            {"ledger": "Cash", "debit": True, "amount": 5000},
            {"ledger": "UPI Debtor", "debit": True, "amount": 2000},
            # No ISDEEMEDPOSITIVE: a negative amount is a debit.
            {"ledger": "BAJAJ FINANCE LIMITED (DEBTOR)", "debit": True, "amount": 24000},
            {"ledger": "Test Customer", "debit": False, "amount": 31000},
        ])
        self.assertNotIn("items", journal)
        self.assertNotIn("gross", journal)

    def test_bulk_journals_are_left_out(self):
        line = "<ALLLEDGERENTRIES.LIST><LEDGERNAME>Expense</LEDGERNAME><AMOUNT>-1.00</AMOUNT></ALLLEDGERENTRIES.LIST>"
        bulk = JOURNAL.replace("</VOUCHER>", line * tally.MAX_JOURNAL_LINES + "</VOUCHER>")
        self.assertEqual(tally.read_journals(tally.collection(bulk.encode()), "Demo", DAY, DAY), [])

    @patch("tally.dashboard", return_value={
        "company": "Demo", "startDate": "2026-11-01", "today": "2026-11-06",
        "purchaseVouchers": True, "journalVouchers": True,
    })
    @patch("tally.check_company")
    @patch("tally.send_range")
    @patch("tally.send_purchase_range")
    @patch("tally.send_journal_range")
    def test_journal_cursor_is_separate(self, journals, purchases, sales, check, config):
        progress = {"next": "2026-11-05", "purchases": {"next": "2026-11-05"}}
        tally.sync("test", progress, lambda _: None)
        first, last = date(2026, 11, 1), date(2026, 11, 6)
        self.assertEqual(journals.call_args_list[0].args, ("test", "Demo", last - tally.DAY, last))
        journals.assert_any_call("test", "Demo", first, first)
        self.assertEqual(progress["journals"]["next"], "2026-11-05")
        journals.side_effect = tally.Problem("Tally rejected export.")
        with self.assertRaisesRegex(tally.Problem, "^Payment journals: "):
            tally.sync("test", progress, lambda _: None)

    @patch("tally.dashboard", return_value={
        "company": "Demo", "startDate": "2026-11-01", "today": "2026-11-06", "purchaseVouchers": True,
    })
    @patch("tally.check_company")
    @patch("tally.send_range")
    @patch("tally.send_purchase_range")
    def test_purchase_cursor_starts_at_pairing_date_after_sales_catch_up(self, purchases, sales, check, config):
        progress = {"next": "2026-11-05", "recheck": "2026-11-03"}
        tally.sync("test", progress, lambda _: None)
        first, last = date(2026, 11, 1), date(2026, 11, 6)
        purchases.assert_any_call("test", "Demo", first, first)
        self.assertEqual(purchases.call_args_list[0].args, ("test", "Demo", last - tally.DAY, last))
        self.assertEqual(progress["purchases"]["next"], "2026-11-05")
        self.assertEqual(progress["next"], "2026-11-05")
        self.assertEqual(progress["recheck"], "2026-11-04")

    @patch("tally.dashboard", return_value={
        "company": "Demo", "startDate": "2026-04-01", "today": "2026-12-23",
        "purchaseVouchers": True, "journalVouchers": True,
    })
    @patch("tally.check_company")
    @patch("tally.send_range")
    @patch("tally.send_purchase_range")
    @patch("tally.send_journal_range")
    def test_earlier_start_date_is_read_by_a_connector_already_caught_up(self, journals, purchases, sales, check, config):
        # The dashboard can move the start date back without an update on the billing PC.
        caught_up = {"next": "2026-12-22", "recheck": "2026-12-10"}
        progress = {**caught_up, "purchases": dict(caught_up), "journals": dict(caught_up)}
        first, recent = date(2026, 4, 1), date(2026, 12, 22)
        for _ in range((recent - first).days + (recent - date(2026, 12, 10)).days):
            tally.sync("test", progress, lambda _: None)
        read = {call.args[2] for call in purchases.call_args_list}
        self.assertEqual({first + tally.DAY * n for n in range((recent - first).days + 1)} - read, set())

    def test_fail_closed(self):
        for data in (b"<ENVELOPE/>", b"<!DOCTYPE foo><ENVELOPE/>", b"<ENVELOPE><LINEERROR>oops</LINEERROR><COLLECTION/></ENVELOPE>"):
            with self.assertRaises(tally.Problem):
                tally.collection(data)
        with self.assertRaises(tally.Problem):
            tally.read_sales(tally.collection(XML.replace("<GUID>synthetic-guid</GUID>", "").encode()), "Demo", DAY, DAY)
        with self.assertRaises(tally.Problem):
            tally.read_sales(tally.collection(XML.encode()), "Demo", DAY + tally.DAY, DAY + tally.DAY)

    @patch("tally.dashboard", return_value={"company": "Demo", "startDate": "2026-11-01", "today": "2026-11-06"})
    @patch("tally.check_company")
    @patch("tally.send_range")
    def test_outage(self, send, check, dashboard):
        progress = {}
        send.side_effect = [None, None, tally.Problem("offline")]
        with self.assertRaises(tally.Problem):
            tally.sync("test", progress, lambda _: None)
        self.assertEqual(progress["next"], "2026-11-02")
        send.side_effect = None
        tally.sync("test", progress, lambda _: None)
        self.assertEqual(progress["next"], "2026-11-05")
        check.assert_called_with("Demo")

    @unittest.skipUnless(sys.platform == "win32", "Windows DPAPI only")
    def test_private_key(self):
        from windows import protect
        encrypted = protect(b"test-key")
        self.assertNotIn(b"test-key", encrypted)
        self.assertEqual(protect(encrypted, True), b"test-key")


if __name__ == "__main__":
    unittest.main()

class StockTest(unittest.TestCase):
    def test_stock(self):
        request = ET.fromstring(tally.export_xml("Demo & Co", DAY, DAY, "stock"))
        self.assertEqual(request.findtext(".//SVCURRENTCOMPANY"), "Demo & Co")
        self.assertEqual(request.findtext(".//TYPE", ""), "Collection")
        row = ET.fromstring('<COLLECTION><STOCKITEM NAME="Model"><MGCOMPANY>Demo</MGCOMPANY><PARENT>Brand</PARENT><CLOSINGBALANCE>2 Nos</CLOSINGBALANCE><CLOSINGVALUE>-12,500.50</CLOSINGVALUE></STOCKITEM></COLLECTION>')
        self.assertEqual(tally.stock_rows(row, "Demo")[0], dict(name="Model", group="Brand", unit="Nos", qty=2, value=12500.5))
        with self.assertRaises(tally.Problem):
            tally.stock_rows(row, "Other")
        with self.assertRaises(tally.Problem):
            tally.stock_rows(row, "Other", single=True)
        row[0].find("MGCOMPANY").text = ""
        with self.assertRaises(tally.Problem):
            tally.stock_rows(row, "Demo")
        self.assertEqual(tally.stock_rows(row, "Demo", single=True)[0]["qty"], 2)
        row[0].find("MGCOMPANY").text = "Demo"
        row[0].find("CLOSINGBALANCE").text = "bad"
        with self.assertRaises(tally.Problem):
            tally.stock_rows(row, "Demo")

    @patch("tally.query")
    @patch("tally.check_company")
    @patch("tally.dashboard")
    def test_direct_stock_does_not_run_vouchers(self, dashboard, check, query):
        dashboard.side_effect = [{"company": "Demo", "today": "2026-11-06", "stockBalances": True}, {"items": 1}]
        query.return_value = ET.fromstring('<COLLECTION><STOCKITEM NAME="Phone"><MGCOMPANY>Demo</MGCOMPANY><CLOSINGBALANCE>4 PCS</CLOSINGBALANCE><CLOSINGVALUE>-10000</CLOSINGVALUE></STOCKITEM></COLLECTION>')
        self.assertEqual(tally.stock_only("demo"), 1)
        check.assert_called_once_with("Demo")
        query.assert_called_once_with("Demo", DAY, DAY, "stock")
        sent = dashboard.call_args.args[1]
        self.assertEqual(set(sent), {"company", "asOf", "stock"})
        self.assertEqual(sent["stock"][0]["qty"], 4)
        self.assertEqual(sent["stock"][0]["value"], 10000)

    def test_each_saved_company_has_a_result(self):
        import tempfile
        from pathlib import Path
        import windows
        with tempfile.TemporaryDirectory() as tmp, patch.object(windows, "protect", return_value=b"fake"), patch.object(windows, "stock_only", side_effect=[tally.Problem("Unavailable"), 4]):
            root = Path(tmp)
            for name in ("A","B"):
                (root / (name+".key")).touch()
                (root / (name+".name")).write_text(name)
            self.assertEqual(windows.sync_paired_stock(root), "A: Unavailable\nB: synced 4 stock items.")

class SupplierPosition(unittest.TestCase):
    def test_only_export(self):
        for kind in ("payments", "creditors"):
            xml = ET.fromstring(tally.export_xml("A&B", DAY, DAY, kind))
            self.assertEqual(xml.findtext("./HEADER/TALLYREQUEST"), "Export")
    def test_signed_balances(self):
        ledgers = ET.fromstring('<C><LEDGER NAME="A"><MGCOMPANY>Shop</MGCOMPANY><CLOSINGBALANCE>-10</CLOSINGBALANCE><MGDEBIT>Yes</MGDEBIT></LEDGER></C>')
        self.assertEqual(tally.creditor_rows(ledgers, "Shop")["A"]["due"], -1000)
        with self.assertRaises(tally.Problem):
            tally.creditor_rows(ledgers, "Other")
    def test_payment_only(self):
        v = ET.fromstring(XML.replace("&#4;", "").replace("<GUID>", "<MGCOMPANY>Shop</MGCOMPANY><GUID>")).find(".//COLLECTION")
        self.assertEqual(tally.payment_totals(v,"Shop",DAY,DAY,{"Cash"}),{"Cash":1850000})
        self.assertEqual(tally.payment_totals(v,"Shop",DAY,DAY,{"Other"}),{})

class AuditTests(unittest.TestCase):
    def test_empty_day_acknowledged_without_import(self):
        from unittest.mock import patch
        import xml.etree.ElementTree as ET
        with patch.object(tally,"query",return_value=ET.Element("COLLECTION")), patch.object(tally,"dashboard",return_value={"complete":True}) as send:
            tally.audit_range("test","shop",{"id":"sample","first":"2026-04-01","last":"2026-04-01"})
            self.assertEqual(send.call_args.args[1]["counts"],dict(sales=0,purchases=0,journals=0,credits=0))
