# Mobile Ghar: check Tally's stock and supplier figures (docs/plans/stock-and-supplier-dues.md).
#
# Read-only. It sends export requests to TallyPrime on this PC and shows the answers on screen.
# It changes nothing in Tally, saves no file and sends nothing over the internet.
#
# To run: open the shop's company in TallyPrime, right-click this file, choose "Run with PowerShell".
# Keep this file plain ASCII: Windows PowerShell 5.1 misreads anything else.
param([int]$Port = 9000)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$Invariant = [Globalization.CultureInfo]::InvariantCulture
$India = [Globalization.CultureInfo]::GetCultureInfo('en-IN')
$MaxBytes = 32MB
$Days = 60
$Report = New-Object System.Collections.ArrayList   # The part that is safe to send: no names, no amounts.
$script:Company = $null

# Single quotes throughout: PowerShell would expand Tally's $$ and $ in double quotes.
$Envelope = @'
<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>
<TYPE>Collection</TYPE><ID>[ID]</ID></HEADER><BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>[SCOPE]</STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="[ID]" ISMODIFY="No">[FIELDS]</COLLECTION>
[FORMULA]</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>
'@
$CompanyField = '<COMPUTE>MGCompany : ##SVCurrentCompany</COMPUTE>'
$StockFields = '<TYPE>StockItem</TYPE><NATIVEMETHOD>Name, Parent, BaseUnits, ClosingBalance, ClosingValue, IsBatchWiseOn</NATIVEMETHOD>'
$SupplierFields = '<TYPE>Ledger</TYPE><CHILDOF>$$GroupSundryCreditors</CHILDOF><BELONGSTO>Yes</BELONGSTO>' +
  '<NATIVEMETHOD>Name, Parent, ClosingBalance, IsBillWiseOn, BillCreditPeriod</NATIVEMETHOD>'
$BillFields = '<TYPE>[TYPE]</TYPE><NATIVEMETHOD>Name, Parent, BillDate, BillCreditPeriod, BillDueDate, ClosingBalance</NATIVEMETHOD><FILTER>MGCheckFilter</FILTER>'
$BillFilter = '<SYSTEM TYPE="Formulae" NAME="MGCheckFilter">$$IsLedOfGrp:$Parent:$$GroupSundryCreditors</SYSTEM>'
$VoucherFields = '<TYPE>Voucher</TYPE><NATIVEMETHOD>Date, VoucherTypeName, PartyLedgerName, IsCancelled</NATIVEMETHOD><FILTER>MGCheckFilter</FILTER>'
$VoucherFilter = '<SYSTEM TYPE="Formulae" NAME="MGCheckFilter">$$[TEST]:$VoucherTypeName AND NOT $IsOptional AND ($Date &gt;= ##SVFromDate) AND ($Date &lt;= ##SVToDate)</SYSTEM>'

function Add-Report([string]$Line) { [void]$Report.Add($Line) }

function Write-Title([string]$Text) {
  Write-Host ''
  Write-Host "== $Text ==" -ForegroundColor Cyan
}

function Read-Answer([string]$Question) {
  $answer = "$(Read-Host "$Question (y = yes, n = no, Enter = didn't check)")".Trim().ToLowerInvariant()
  if ($answer.StartsWith('y')) { return 'yes' }
  if ($answer.StartsWith('n')) { return 'NO' }
  return 'not checked'
}

# Sends one export request to Tally on this PC. There is no other request in this script.
function Get-TallyRows([string]$Id, [string]$Fields, [string]$Formula, [DateTime]$From, [DateTime]$To) {
  $scope = ''
  if ($script:Company) {
    $scope = '<SVCURRENTCOMPANY>' + [Security.SecurityElement]::Escape($script:Company) + '</SVCURRENTCOMPANY>' +
      '<SVFROMDATE TYPE="Date">' + $From.ToString('yyyyMMdd', $Invariant) + '</SVFROMDATE>' +
      '<SVTODATE TYPE="Date">' + $To.ToString('yyyyMMdd', $Invariant) + '</SVTODATE>'
    $Fields += $CompanyField
  }
  $body = $Envelope.Replace('[ID]', $Id).Replace('[FIELDS]', $Fields).Replace('[FORMULA]', $Formula).Replace('[SCOPE]', $scope)
  $bytes = [Text.Encoding]::UTF8.GetBytes($body)
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $request = [Net.HttpWebRequest][Net.WebRequest]::Create("http://127.0.0.1:$Port/")
  $request.Method = 'POST'
  $request.ContentType = 'text/xml; charset=utf-8'
  $request.Proxy = $null
  $request.Timeout = 180000
  $request.ReadWriteTimeout = 180000
  $request.ServicePoint.Expect100Continue = $false
  $request.ContentLength = $bytes.Length
  $buffer = New-Object IO.MemoryStream
  try {
    $stream = $request.GetRequestStream()
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Close()
    $response = $request.GetResponse()
    try {
      $reader = $response.GetResponseStream()
      $chunk = New-Object byte[] 65536
      while (($read = $reader.Read($chunk, 0, $chunk.Length)) -gt 0) {
        $buffer.Write($chunk, 0, $read)
        if ($buffer.Length -gt $MaxBytes) { throw 'The answer from Tally is over 32 MB.' }
      }
    } finally { $response.Close() }
  } catch [Net.WebException] {
    throw "No answer from Tally on port $Port. Open the company in TallyPrime and check its HTTP server is on."
  }
  $clock.Stop()

  $data = $buffer.ToArray()
  $encoding = [Text.Encoding]::UTF8
  if ($data.Length -ge 2 -and (($data[0] -eq 0xFF -and $data[1] -eq 0xFE) -or ($data[0] -eq 0x3C -and $data[1] -eq 0))) {
    $encoding = [Text.Encoding]::Unicode
  } elseif ($data.Length -ge 2 -and $data[0] -eq 0xFE -and $data[1] -eq 0xFF) {
    $encoding = [Text.Encoding]::BigEndianUnicode
  }
  $text = $encoding.GetString($data).TrimStart([char]0xFEFF)
  if ($text -match '<!DOCTYPE|<!ENTITY') { throw 'Tally sent XML this script does not accept.' }
  # Tally puts control characters in its XML, such as &#4; for Not Applicable.
  $text = [regex]::Replace($text, '&#(?:0*(?:[0-9]|[12][0-9]|3[01])|[xX]0*1?[0-9a-fA-F]);', '')
  $text = [regex]::Replace($text, '[\x00-\x08\x0B\x0C\x0E-\x1F]', '')
  $xml = New-Object Xml.XmlDocument
  $xml.XmlResolver = $null
  try { $xml.LoadXml($text) } catch { throw 'Could not read the XML from Tally.' }

  $problem = $xml.SelectSingleNode('//LINEERROR')
  if ($problem) {
    Write-Host "Tally said: $($problem.InnerText)" -ForegroundColor Yellow
    throw 'Tally refused the request. Its message is on screen above.'
  }
  $status = $xml.SelectSingleNode('/ENVELOPE/HEADER/STATUS')
  $collection = $xml.SelectSingleNode('//COLLECTION')
  if (-not $collection -or ($status -and $status.InnerText.Trim() -eq '0')) { throw 'Tally refused the request.' }
  $rows = @($collection.SelectNodes('*'))
  foreach ($row in $rows) {
    $source = Get-Text $row 'MGCOMPANY'
    if ($script:Company -and $source -and $source -ne $script:Company) { throw 'Tally answered for a different company.' }
  }
  return @{ Rows = $rows; Cost = ('{0:0.0} s, {1:N0} KB' -f $clock.Elapsed.TotalSeconds, ($data.Length / 1KB)) }
}

function Get-Text($Node, [string]$Tag) {
  $child = $Node.SelectSingleNode($Tag)
  if ($child) { return $child.InnerText.Trim() }
  return ''
}

function Get-Name($Node) {
  $name = Get-Text $Node 'NAME'
  if ($name) { return $name }
  return $Node.GetAttribute('NAME').Trim()
}

# The number with its sign, or $null when the text is not one plain number. Blank is zero, as Tally leaves it.
function ConvertTo-Number([string]$Text, [switch]$Quantity) {
  if (-not $Text.Trim()) { return [decimal]0 }
  $pattern = '^\s*([+-]?\d[\d,]*(?:\.\d+)?)\s*$'
  if ($Quantity) { $pattern = '^\s*([+-]?\d[\d,]*(?:\.\d+)?)(?:\s*[^\d\s][^\d]*)?$' }
  $match = [regex]::Match($Text, $pattern)
  if (-not $match.Success) { return $null }
  return [decimal]::Parse($match.Groups[1].Value.Replace(',', ''), [Globalization.NumberStyles]::Float, $Invariant)
}

# How Tally writes a value, with every digit shown as 9, so the format can be shared without the figure.
function Get-Shapes($Values) {
  $shapes = @($Values | Where-Object { $_ } | ForEach-Object { [regex]::Replace($_, '\d+', '9') } | Group-Object |
    Sort-Object Count -Descending | Select-Object -First 6 | ForEach-Object { "'$($_.Name)' x$($_.Count)" })
  if ($shapes.Count) { return $shapes -join ', ' }
  return 'none'
}

function Format-Rupees([decimal]$Amount) { return 'Rs ' + $Amount.ToString('N2', $India) }

function Format-Balance([decimal]$Amount) {
  if ($Amount -gt 0) { return 'Shop owes ' + (Format-Rupees $Amount) }
  if ($Amount -lt 0) { return 'Advance ' + (Format-Rupees (-$Amount)) }
  return 'Nothing due'
}

# Runs one part. A failure is reported and the next part still runs.
function Invoke-Part([string]$Title, [scriptblock]$Work) {
  Write-Title $Title
  try { . $Work } catch {
    Write-Host "Could not finish: $($_.Exception.Message)" -ForegroundColor Yellow
    Add-Report "$($Title): FAILED. $($_.Exception.Message)"
  }
}

function Get-Sum($Rows, [string]$Field) {
  $total = [decimal]0
  foreach ($row in $Rows) { if ($null -ne $row.$Field) { $total += $row.$Field } }
  return $total
}

function Get-Suppliers([DateTime]$On) {
  $answer = Get-TallyRows 'MGCheckSuppliers' $SupplierFields '' $On $On
  $answer.Rows = @($answer.Rows | ForEach-Object {
    New-Object PSObject -Property @{ Name = Get-Name $_; Group = Get-Text $_ 'PARENT'; Raw = Get-Text $_ 'CLOSINGBALANCE'
      Balance = ConvertTo-Number (Get-Text $_ 'CLOSINGBALANCE'); BillWise = (Get-Text $_ 'ISBILLWISEON') -eq 'Yes'
      Credit = Get-Text $_ 'BILLCREDITPERIOD' }
  })
  return $answer
}

function Get-Parties([string]$Test) {
  $answer = Get-TallyRows 'MGCheckVouchers' $VoucherFields $VoucherFilter.Replace('[TEST]', $Test) $Today.AddDays(-$Days) $Today
  $answer.Rows = @($answer.Rows | Where-Object { (Get-Text $_ 'ISCANCELLED') -ne 'Yes' } | ForEach-Object { Get-Text $_ 'PARTYLEDGERNAME' } | Where-Object { $_ })
  return $answer
}

function Select-Company {
  $names = @((Get-TallyRows 'MGLoadedCompanies' '<TYPE>Company</TYPE><NATIVEMETHOD>Name</NATIVEMETHOD>' '' $Today $Today).Rows | ForEach-Object { Get-Name $_ } | Where-Object { $_ })
  if (-not $names.Count) { throw 'No company is open in TallyPrime.' }
  Add-Report "Companies open: $($names.Count)"
  if ($names.Count -eq 1) { return $names[0] }
  Write-Host 'Companies open in Tally:'
  for ($i = 0; $i -lt $names.Count; $i++) { Write-Host "  $($i + 1). $($names[$i])" }
  for ($try = 0; $try -lt 5; $try++) {
    $choice = 0
    if ([int]::TryParse("$(Read-Host 'Type the number of the company to check')", [ref]$choice) -and $choice -ge 1 -and $choice -le $names.Count) { return $names[$choice - 1] }
  }
  throw 'No company was chosen.'
}

$Today = [DateTime]::Today
$suppliers = $null

Write-Host 'Mobile Ghar: check stock and supplier figures in Tally' -ForegroundColor Cyan
Write-Host 'This only reads. It changes nothing in Tally, saves no file and sends nothing over the internet.'
Write-Host 'Run it at a quiet time: Tally may pause for a few seconds while it answers.'

try {
  $script:Company = Select-Company
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Yellow
  [void](Read-Host 'Press Enter to close')
  exit 1
}
Write-Host "Checking: $($script:Company)"

Invoke-Part 'Stock' {
  $answer = Get-TallyRows 'MGCheckStock' $StockFields '' $Today $Today
  $items = @($answer.Rows | ForEach-Object {
    New-Object PSObject -Property @{ Name = Get-Name $_; Group = Get-Text $_ 'PARENT'; Raw = Get-Text $_ 'CLOSINGBALANCE'; RawValue = Get-Text $_ 'CLOSINGVALUE'
      Pieces = ConvertTo-Number (Get-Text $_ 'CLOSINGBALANCE') -Quantity; Value = ConvertTo-Number (Get-Text $_ 'CLOSINGVALUE'); Batch = (Get-Text $_ 'ISBATCHWISEON') -eq 'Yes' }
  })
  $held = @($items | Where-Object { $_.Pieces -ne 0 -and $null -ne $_.Pieces })
  $below = @($held | Where-Object { $_.Pieces -lt 0 })
  $unread = @($items | Where-Object { $null -eq $_.Pieces })
  $tracked = @($held | Where-Object { $_.Batch })
  Add-Report "Stock: $($items.Count) items, $($held.Count) with stock, $($below.Count) below zero, $($unread.Count) not readable. $($answer.Cost)"
  Add-Report "Stock quantity looks like: $(Get-Shapes @($items | ForEach-Object { $_.Raw }))"
  Add-Report "Stock value looks like: $(Get-Shapes @($items | ForEach-Object { $_.RawValue }))"
  Add-Report "Items with stock tracked by batch or IMEI: $($tracked.Count) of $($held.Count)"
  Add-Report "Stock groups in use: $(@($held | ForEach-Object { $_.Group } | Select-Object -Unique).Count)"
  Write-Host "$($items.Count) items in Tally, $($held.Count) with stock."
  Write-Host "All pieces: $((Get-Sum $held 'Pieces').ToString('N0', $India))   Stock value as Tally sends it: $(Format-Rupees (Get-Sum $items 'Value'))"
  Write-Host 'In Tally press Alt+G, open Stock Summary for today, and compare.'
  Add-Report "Whole stock value matches Stock Summary, ignoring a minus sign: $(Read-Answer 'Does the total stock value match, ignoring a minus sign?')"

  Write-Host 'Now three models, then one whole brand.'
  $asked = 0
  foreach ($label in 'Model 1', 'Model 2', 'Model 3', 'One brand') {
    $find = "$(Read-Host "$label - type part of the name as in Tally (Enter to skip)")".Trim()
    if (-not $find) { continue }
    $asked++
    $found = @($items | Where-Object { ($_.Name + ' ' + $_.Group).IndexOf($find, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.Pieces -ne 0 })
    foreach ($item in ($found | Sort-Object Name | Select-Object -First 25)) {
      $tag = ''
      if ($item.Batch) { $tag = '  [IMEI/batch]' }
      Write-Host ('  {0,-48} {1,12}  Rs {2,16}  {3}{4}' -f $item.Name, $item.Raw, $item.RawValue, $item.Group, $tag)
    }
    if ($found.Count -gt 25) { Write-Host "  ... and $($found.Count - 25) more items" }
    Write-Host "  Total: $((Get-Sum $found 'Pieces').ToString('N0', $India)) pieces in $($found.Count) items"
    Add-Report "$label pieces match Stock Summary: $(Read-Answer 'Do the pieces match Stock Summary?')"
  }
  if (-not $asked) { Add-Report 'No model or brand was compared.' }
}

Invoke-Part 'Suppliers' {
  $answer = Get-Suppliers $Today
  $script:suppliers = $answer.Rows
  $all = $script:suppliers
  $owed = @($all | Where-Object { $_.Balance -gt 0 })
  $advance = @($all | Where-Object { $_.Balance -lt 0 })
  Add-Report "Suppliers: $($all.Count) ledgers, $($owed.Count) owed, $($advance.Count) with an advance, $(@($all | Where-Object { $null -eq $_.Balance }).Count) not readable. $($answer.Cost)"
  Add-Report "Supplier balance looks like: $(Get-Shapes @($all | ForEach-Object { $_.Raw }))"
  Add-Report "Bill-by-bill balances on: $(@($all | Where-Object { $_.BillWise }).Count) of $($all.Count) suppliers. Credit period set: $(@($all | Where-Object { $_.Credit }).Count)"
  Add-Report "Supplier groups in use: $(@($all | ForEach-Object { $_.Group } | Select-Object -Unique).Count)"
  $owedTotal = Get-Sum $owed 'Balance'
  $advanceTotal = -(Get-Sum $advance 'Balance')
  Write-Host "Shop owes $(Format-Rupees $owedTotal) to $($owed.Count) suppliers. Advances: $(Format-Rupees $advanceTotal) with $($advance.Count)."
  Write-Host "Owed less advances: $(Format-Rupees ($owedTotal - $advanceTotal))"
  Write-Host 'In Tally press Alt+G, open Group Summary for Sundry Creditors, and compare the closing balance.'
  Add-Report "Sundry Creditors total matches: $(Read-Answer 'Does owed less advances match?')"

  Write-Host 'Now three suppliers. Include one with an advance if you know one.'
  $asked = 0
  foreach ($label in 'Supplier 1', 'Supplier 2', 'Supplier 3') {
    $find = "$(Read-Host "$label - type part of the name as in Tally (Enter to skip)")".Trim()
    if (-not $find) { continue }
    $found = @($all | Where-Object { $_.Name.IndexOf($find, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
    if (-not $found.Count) {
      Write-Host '  Not found under Sundry Creditors.'
      Add-Report "$($label): not found under Sundry Creditors"
      continue
    }
    $asked++
    foreach ($s in ($found | Sort-Object Name | Select-Object -First 10)) {
      $balance = 'Not readable: ' + $s.Raw
      if ($null -ne $s.Balance) { $balance = Format-Balance $s.Balance }
      Write-Host ('  {0,-48} {1}' -f $s.Name, $balance)
    }
    $kind = 'nothing due'
    if (@($found | Where-Object { $_.Balance -gt 0 }).Count) { $kind = 'owed' }
    if (@($found | Where-Object { $_.Balance -lt 0 }).Count) { $kind = 'has an advance' }
    Add-Report "$label ($kind) matches its ledger: $(Read-Answer 'Does it match the closing balance in the ledger, and is owed or advance the right way round?')"
  }
  if (-not $asked) { Add-Report 'No supplier was compared.' }
}

Invoke-Part 'Balance date' {
  if (-not $script:suppliers) { throw 'Skipped, because suppliers could not be read.' }
  $answer = Get-Suppliers $Today.AddDays(-30)
  $before = @{}
  foreach ($s in $answer.Rows) { $before[$s.Name] = $s.Raw }
  $moved = @($script:suppliers | Where-Object { $before.ContainsKey($_.Name) -and $before[$_.Name] -ne $_.Raw })
  $text = "$($moved.Count) of $($script:suppliers.Count) balances differ from 30 days ago"
  if (-not $moved.Count) { $text += ', so Tally may be ignoring the date asked for' }
  Write-Host "$text."
  Add-Report "Balance date: $text. $($answer.Cost)"
}

Invoke-Part 'Unpaid bills' {
  if (-not $script:suppliers) { throw 'Skipped, because suppliers could not be read.' }
  # Tally's help names this type both ways. Use the first that returns bills.
  $answer = $null
  foreach ($type in 'Bill', 'Bills') {
    try {
      $reply = Get-TallyRows 'MGCheckBills' $BillFields.Replace('[TYPE]', $type) $BillFilter $Today $Today
      if (-not $answer -or $reply.Rows.Count) { $answer = $reply; $used = $type }
      if ($reply.Rows.Count) { break }
    } catch {
      if ($type -eq 'Bills' -and -not $answer) { throw }
    }
  }
  $bills = @($answer.Rows | ForEach-Object {
    New-Object PSObject -Property @{ Supplier = Get-Text $_ 'PARENT'; Raw = Get-Text $_ 'CLOSINGBALANCE'; Balance = ConvertTo-Number (Get-Text $_ 'CLOSINGBALANCE')
      Date = Get-Text $_ 'BILLDATE'; Due = Get-Text $_ 'BILLDUEDATE'; Credit = Get-Text $_ 'BILLCREDITPERIOD' }
  })
  $open = @($bills | Where-Object { $_.Balance -ne 0 -and $null -ne $_.Balance })
  Add-Report "Unpaid bills: $($bills.Count) sent as type $used, $($open.Count) with a balance. $($answer.Cost)"
  Add-Report "Bills with a balance that have a date: $(@($open | Where-Object { $_.Date }).Count), a due date: $(@($open | Where-Object { $_.Due }).Count), a credit period: $(@($open | Where-Object { $_.Credit }).Count)"
  Add-Report "Bill date looks like: $(Get-Shapes @($open | ForEach-Object { $_.Date })). Due date: $(Get-Shapes @($open | ForEach-Object { $_.Due })). Credit period: $(Get-Shapes @($open | ForEach-Object { $_.Credit })). Balance: $(Get-Shapes @($open | ForEach-Object { $_.Raw }))"
  Write-Host "$($open.Count) unpaid bills."
  if ($open.Count) {
    $sums = @{}
    foreach ($bill in $open) { $sums[$bill.Supplier] = [decimal]$sums[$bill.Supplier] + $bill.Balance }
    $same = 0
    $different = 0
    foreach ($s in $script:suppliers) {
      if (-not $sums.ContainsKey($s.Name) -or $null -eq $s.Balance) { continue }
      if ([Math]::Abs($sums[$s.Name] - $s.Balance) -lt 1) { $same++ } else {
        $different++
        Write-Host "  $($s.Name): bills $(Format-Rupees $sums[$s.Name]), ledger $(Format-Rupees $s.Balance)"
      }
    }
    Add-Report "Suppliers whose bills add up to their balance: $same. Don't add up: $different"
  }
}

Invoke-Part "Purchases and payments, last $Days days" {
  if (-not $script:suppliers) { throw 'Skipped, because suppliers could not be read.' }
  $known = @{}
  foreach ($s in $script:suppliers) { $known[$s.Name] = $true }
  $bought = Get-Parties 'IsPurchase'
  $outside = @($bought.Rows | Where-Object { -not $known.ContainsKey($_) } | Select-Object -Unique)
  Add-Report "Purchase vouchers: $($bought.Rows.Count). Suppliers on them outside Sundry Creditors: $($outside.Count). $($bought.Cost)"
  Write-Host "$($bought.Rows.Count) purchases. Suppliers outside Sundry Creditors: $($outside.Count)"
  foreach ($name in $outside) { Write-Host "  $name" }

  $paid = Get-Parties 'IsPayment'
  $toSuppliers = @($paid.Rows | Where-Object { $known.ContainsKey($_) })
  $paidNames = @{}
  foreach ($name in $toSuppliers) { $paidNames[$name] = $true }
  $owed = @($script:suppliers | Where-Object { $_.Balance -gt 0 })
  $unpaid = @($owed | Where-Object { -not $paidNames.ContainsKey($_.Name) })
  Add-Report "Payment vouchers: $($paid.Rows.Count), of which $($toSuppliers.Count) to $($paidNames.Count) suppliers. Suppliers owed with no payment voucher: $($unpaid.Count) of $($owed.Count). $($paid.Cost)"
  Write-Host "$($toSuppliers.Count) payments to $($paidNames.Count) suppliers. $($unpaid.Count) of $($owed.Count) suppliers owed money had none."
}

Write-Title 'Two last questions'
Add-Report "Every supplier payment is entered in Tally (ask the owner): $(Read-Answer 'Ask the owner: is every payment to a supplier entered in Tally?')"
Add-Report "Tally froze or billing was held up: $(Read-Answer 'Did Tally freeze or hold up billing while this ran?')"

Write-Host ''
Write-Host '===== COPY FROM HERE. No names or amounts below. =====' -ForegroundColor Green
Write-Host "Tally check 1, PowerShell $($PSVersionTable.PSVersion)"
foreach ($line in $Report) { Write-Host $line }
Write-Host '===== TO HERE =====' -ForegroundColor Green
Write-Host 'Send only the part between the two green lines. Names and amounts are above it.'
[void](Read-Host 'Press Enter to close')
