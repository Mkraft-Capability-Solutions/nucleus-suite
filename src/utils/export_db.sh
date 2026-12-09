#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e

# 1. Load environment variables from .env
if [ -f .env ]; then
    export $(grep -v '^#' .env | xargs)
else
    echo "Error: .env file not found in current directory."
    exit 1
fi

OUTPUT_BASE="Nucleus-Suite-HRMS-DB-Sheets"
TEMP_CSV="${OUTPUT_BASE}_temp.csv"
FINAL_XLSX="${OUTPUT_BASE}.xlsx"

echo "Extracting table '${TABLE_NAME}' from ${DB_TYPE} database '${DB_NAME}'..."

# 2. Export Database Table to CSV via CLI
if [ "$DB_TYPE" == "mysql" ]; then
    mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p"$DB_PASS" "$DB_NAME" \
        -e "SELECT * FROM ${TABLE_NAME};" --batch --raw | sed 's/\t/,/g' > "$TEMP_CSV"

elif [ "$DB_TYPE" == "postgres" ] || [ "$DB_TYPE" == "postgresql" ]; then
    export PGPASSWORD="$DB_PASS"
    psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" \
        -c "\COPY (SELECT * FROM ${TABLE_NAME}) TO '${TEMP_CSV}' WITH CSV HEADER;"
    unset PGPASSWORD
else
    echo "Unsupported DB_TYPE: $DB_TYPE. Use 'mysql' or 'postgres'."
    exit 1
fi

# 3. Convert CSV to Excel (.xlsx) and Upload to Google Sheets
echo "Converting to ${FINAL_XLSX} and syncing with Google Sheets..."

python3 - <<EOF
import os
import pandas as pd
import gspread
from google.oauth2.service_account import Credentials

csv_file = "${TEMP_CSV}"
xlsx_file = "${FINAL_XLSX}"
creds_file = "${GOOGLE_CREDS_FILE}"
sheet_name = "${GOOGLE_SHEET_NAME}"

# Read CSV and save as local Excel file
df = pd.read_csv(csv_file).fillna("")
df.to_excel(xlsx_file, index=False, engine="openpyxl")
print(f"Saved local Excel file: {os.path.abspath(xlsx_file)}")

# Upload to Google Sheets
if creds_file and os.path.exists(creds_file):
    scopes = ["https://googleapis.com", "https://googleapis.com"]
    creds = Credentials.from_service_account_file(creds_file, scopes=scopes)
    client = gspread.authorize(creds)

    try:
        sheet = client.open(sheet_name)
    except gspread.SpreadsheetNotFound:
        sheet = client.create(sheet_name)

    worksheet = sheet.sheet1
    worksheet.clear()
    worksheet.update(range_name="A1", values=[df.columns.values.tolist()] + df.values.tolist())
    print(f"Successfully updated Google Sheet: {sheet.url}")
else:
    print("Warning: GOOGLE_CREDS_FILE not found. Skipped Google Sheets upload.")
EOF

# 4. Clean up temporary CSV file
rm -f "$TEMP_CSV"
echo "Done!"
