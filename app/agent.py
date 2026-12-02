import re

from openai import OpenAI


def extract_sql(text: str) -> str:
    cleaned = text.strip()
    fence = re.search(r"```(?:sql)?\s*(.*?)```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    if cleaned.lower().startswith("sql"):
        cleaned = cleaned[3:].strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    return cleaned


def generate_sql(question: str, schema: str, settings) -> str:
    client = OpenAI(api_key=settings.openai_api_key, base_url=settings.openai_base_url)
    response = client.chat.completions.create(
        model=settings.openai_model,
        temperature=0,
        messages=[
            {
                "role": "system",
                "content": (
                    "You are a Postgres SQL generator. "
                    "Return only one read-only SELECT or WITH query. "
                    "No explanation, no markdown."
                ),
            },
            {
                "role": "user",
                "content": f"Database schema:\n{schema}\n\nQuestion:\n{question}",
            },
        ],
    )
    content = response.choices[0].message.content or ""
    return extract_sql(content)
