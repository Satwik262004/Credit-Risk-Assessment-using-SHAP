import joblib
from contextlib import asynccontextmanager
import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel
from fastapi.staticfiles import StaticFiles

ml_model = {}

@asynccontextmanager
async def lifespan(app : FastAPI):
     ml_model['model'] = joblib.load('credit_risk_model.pkl')
     ml_model['threshold'] = joblib.load('best_threshold.pkl')

     yield # Server ko rok kr rkhega band hone se

     ml_model.clear() 

app = FastAPI(lifespan=lifespan)

# Pydantic Model
class CreditCheck(BaseModel):
    person_age: int 
    person_income: float 
    person_home_ownership: str
    person_emp_length: float
    loan_intent: str
    loan_grade: str
    loan_amnt: float
    loan_int_rate: float
    loan_percent_income: float 
    cb_person_default_on_file: str
    cb_person_cred_hist_length: int


@app.post('/predict')
def predict(data:CreditCheck):
    input_data = pd.DataFrame([data.model_dump()])

    probability = ml_model['model'].predict_proba(input_data)[:,1][0]

    prediction = int(probability >= ml_model['threshold'])

    return {
         "default_probability": float(probability),
         "default_prediction":prediction,
         "threshold": ml_model['threshold'],
         "Result": "High Risk" if prediction == 1  else "Low Risk"
    }

app.mount("/",StaticFiles(directory='static',html=True),name='static')