"""Curated offline code snippets for the Django editor."""
SNIPPETS = [
    {"id": "py-loop", "language": "python", "title": "For loop with enumerate",
     "code": "for index, value in enumerate(items):\n    print(index, value)"},
    {"id": "py-func", "language": "python", "title": "Function with type hints",
     "code": "def add(a: int, b: int) -> int:\n    return a + b"},
    {"id": "py-try", "language": "python", "title": "Safe exception handling",
     "code": "try:\n    value = int(text)\nexcept ValueError:\n    value = 0"},
    {"id": "js-fetch", "language": "javascript", "title": "Fetch JSON from an API",
     "code": "const res = await fetch('/api/status');\nconst data = await res.json();\nconsole.log(data);"},
    {"id": "js-debounce", "language": "javascript", "title": "Debounce a function",
     "code": "function debounce(fn, ms) {\n  let t;\n  return (...a) => {\n    clearTimeout(t);\n    t = setTimeout(() => fn(...a), ms);\n  };\n}"},
    {"id": "html-form", "language": "html", "title": "Accessible HTML form",
     "code": "<form action='/submit' method='post'>\n  <label for='name'>Name</label>\n  <input id='name' name='name' required>\n  <button type='submit'>Send</button>\n</form>"},
    {"id": "java-main", "language": "java", "title": "Java main method",
     "code": "public class Main {\n    public static void main(String[] args) {\n        System.out.println(\"Hello\");\n    }\n}"},
]
