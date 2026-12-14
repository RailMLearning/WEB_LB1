(async () => {
  const login = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: prompt("Логин администратора"),
      password: prompt("Пароль администратора")
    })
  }).then(r => r.json());

  if (!login.accessToken) {
    throw new Error("Не удалось войти");
  }

  const randomInt = (min, max) =>
    Math.floor(Math.random() * (max - min + 1)) + min;

  const names = [
    "Иван Иванов", "Анна Смирнова", "Пётр Петров",
    "Мария Кузнецова", "Алексей Соколов", "Елена Попова"
  ];

  const groups = ["M3301", "M3302", "P3114", "P3101", "A3201"];
  const usedIsu = new Set();

  for (let i = 0; i < 100; i++) {
    let isu;

    do {
      isu = String(randomInt(100000, 999999));
    } while (usedIsu.has(isu));

    usedIsu.add(isu);

    const student = {
      isu,
      fio: names[randomInt(0, names.length - 1)],
      grid: groups[randomInt(0, groups.length - 1)],
      dnum: randomInt(1, 12),
      rnum: randomInt(1, 400),
      expdate: `${randomInt(2027, 2030)}-${String(randomInt(1, 12)).padStart(2, "0")}-${String(randomInt(1, 28)).padStart(2, "0")}`,
      foreigner: Math.random() > 0.8,
      notes: `Автоматический студент ${i + 1}`
    };

    const response = await fetch("/api/requests", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${login.accessToken}`
      },
      body: JSON.stringify(student)
    });

    if (!response.ok) {
      console.error(`Ошибка ${i + 1}:`, await response.text());
    } else {
      console.log(`${i + 1}/100: ИСУ ${isu}`);
    }
  }

  console.log("Готово");
})();


(async () => {
  const n = Number(prompt("Сколько удалить?", "10"));

  const login = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: prompt("Логин администратора"),
      password: prompt("Пароль администратора")
    })
  }).then(response => response.json());

  if (!login.accessToken) {
    throw new Error("Не удалось войти");
  }

  const response = await fetch(
    `/api/requests?sort=isu&order=asc&page=0&size=${n}`,
    {
      headers: {
        Authorization: `Bearer ${login.accessToken}`
      }
    }
  );

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const students = await response.json();

  for (const student of students) {
    const deleted = await fetch(`/api/requests/${student.isu}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${login.accessToken}`
      }
    });

    if (deleted.ok) {
      console.log(`Удалён ИСУ ${student.isu}`);
    } else {
      console.error(`Не удалён ИСУ ${student.isu}:`, await deleted.text());
    }
  }

  console.log(`Готово: обработано ${students.length} студентов`);
})();