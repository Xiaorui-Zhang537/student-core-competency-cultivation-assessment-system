# Student dashboard wire contract - offline observation

Exact product baseline b78c23e5b2d84e371b68e135c6f27ab4a2216538, DTO blob 19853a7188e102eba4ab851b8c0e02996bf27afc. Both application YAMLs configure Jackson non_null; DashboardServiceImpl builds Stats and all mapper lists, with a recent-course fallback. Mapper result lists can validly be empty. DTO IDs, strings and grade score are boxed/nullable, while statistics and course progress are primitive.

Actual isolated JDK 17 compilation of this DTO and the synthetic harness with Jackson 2.19.2 and Lombok, using configured NON_NULL inclusion. Both serialization assertions passed; actual output in serialization.jsonl (SHA256 6f771ef06463dc7518ac284344f48bc63ac65dcdf955643eef1287fe9d415b06). This does not run a server or database. It shows zero and empty arrays are real data; omitted nullable fields remain legitimate. Historical browser fixtures additionally use sparse counters and string numeric values, and keep those accepted when the aggregate contains a recognized field.

No change to Java source, mapper, score, model, permission, schema or production data.
