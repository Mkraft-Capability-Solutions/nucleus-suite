import os
import pandas as pd
from sqlalchemy import create_engine
from dotenv import load_dotenv
import gspread
from google.oauth2.service_account import Credentials

# Load variables from .env
load_dotenv()

def export_and_upload():
    # 1. Database Connection Details
    db_type = os.getenv("DB_TYPE", "mysql+pymysql")
    db_user = os.getenv("DB_USER")
    db_pass = os.getenv("DB_PASS")
    db_host = os.getenv("DB_HOST")
    db_port = os.getenv("DB_PORT")
    db_name = os.getenv("DB_NAME")
    table_name = os.getenv("TABLE_NAME")

    # 2. Connect to DB and read table
    connection_string = f"{db_type}://{db_user}:{db_pass}@{db_host}:{db_port}/{db_name}"
    engine = create_engine(connection_string)
    
    print(f"Fetching data from table: {table_name}...")
    df = pd.read_sql_table(table_name, con=engine)

    # Convert datetime/timezone columns to string to avoid Excel/Sheets formatting errors
    for col in df.select_dtypes(include=['datetimetz', 'datetime64[ns]']).columns:
        df[col] = df[col].astype(str)
    df = df.fillna("") # Replace NaN with empty strings for Google Sheets compatibility

    # 3. Save to Local Excel File in current folder
    excel_filename = "Nucleus-Suite-HRMS-DB-Sheets.xlsx"
    df.to_excel(excel_filename, index=False, engine='openpyxl')
    print(f"Saved local Excel file: {os.path.abspath(excel_filename)}")

    # 4. Upload to Google Sheets
    creds_file = os.getenv("GOOGLE_CREDS_FILE")
    sheet_name = os.getenv("GOOGLE_SHEET_NAME", "Nucleus-Suite-HRMS-DB-Sheets")

    if creds_file and os.path.exists(creds_file):
        print("Uploading data to Google Sheets...")
        scopes = [
            "https://googleapis.com",
            "https://googleapis.com"
        ]
        creds = Credentials.from_service_account_file(creds_file, scopes=scopes)
        client = gspread.authorize(creds)

        # Open existing sheet or create a new one
        try:
            spreadsheet = client.open(sheet_name)
        except gspread.SpreadsheetNotFound:
            spreadsheet = client.create(sheet_name)
            # Optional: Share it with your personal email so you can see it in your Drive
            # spreadsheet.share('your_email@gmail.com', perm_type='user', role='writer')

        # Select the first tab, clear old data, and write new data
        worksheet = spreadsheet.sheet1
        worksheet.clear()
        
        data_to_upload = [df.columns.values.tolist()] + df.values.tolist()
        worksheet.update(range_name="A1", values=data_to_upload)
        
        print(f"Successfully updated Google Sheet: '{sheet_name}'")
        print(f"Sheet URL: {spreadsheet.url}")
    else:
        print("Google credentials file not found. Skipping Google Sheets upload.")

if __name__ == "__main__":
    export_and_upload()
