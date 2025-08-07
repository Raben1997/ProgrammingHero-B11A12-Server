const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const app = express();
const port = process.env.PORT || 3000;
require("dotenv").config();
const admin = require("firebase-admin");
const serviceAccount = require("./serviceAccountKey.json");
const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

app.use(cors());
app.use(express.json());

const uri = `mongodb+srv://${process.env.DB_USERNAME}:${process.env.DB_PASSWORD}@cluster0.blwo8f0.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    // await client.connect();

    const usersCollection = client
      .db("scholarship_management_system_db")
      .collection("users");
    const scholarshipsCollection = client
      .db("scholarship_management_system_db")
      .collection("scholarships");
    const scholarshipsReviewCollection = client
      .db("scholarship_management_system_db")
      .collection("reviews");
    const applicationsCollection = client
      .db("scholarship_management_system_db")
      .collection("applications");


    const verifyFirebaseToken = async (req, res, next) => {
      const authHeader = req.headers.authorization;

      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res
          .status(401)
          .json({ message: "Unauthorized access. No token provided." });
      }

      const token = authHeader.split(" ")[1];

      try {
        const decodedUser = await admin.auth().verifyIdToken(token);
        req.user = decodedUser;
        next();
      } catch (error) {
        res.status(403).json({ message: "Forbidden: Invalid token" });
      }
    };

    app.post("/users", async (req, res) => {
      const user = req.body;

      try {
        const existingUser = await usersCollection.findOne({
          email: user.email,
        });

        if (existingUser) {
          return res.status(200).send({ message: "User already exists" });
        }

        const result = await usersCollection.insertOne(user);
        res.send(result);
      } catch (err) {
        res.status(500).send({ message: "Failed to save user", error: err });
      }
    });

    app.get("/users", verifyFirebaseToken, async (req, res) => {
      try {
        const users = await usersCollection.find().toArray();
        res.status(200).send(users);
      } catch (error) {
        res.status(500).send({ message: "Failed to fetch users", error });
      }
    });

    app.get("/users/role/:email", verifyFirebaseToken, async (req, res) => {
      const email = req.params.email;

      try {
        const user = await usersCollection.findOne({
          email: { $regex: new RegExp(`^${email}$`, "i") },
        });

        if (user) {
          res.send({ role: user.role?.toLowerCase() });
        } else {
          res.status(404).send({ message: "User not found" });
        }
      } catch (err) {
        res.status(500).send({ message: "Error fetching role", error: err });
      }
    });

    app.patch("/users/:id/role", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;
      const { role } = req.body;

      try {
        const result = await usersCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { role: role.toLowerCase() } }
        );

        if (result.modifiedCount === 1) {
          res.send({ success: true });
        } else {
          res.status(404).send({
            success: false,
            message: "User not found or role unchanged",
          });
        }
      } catch (err) {
        res.status(500).send({
          success: false,
          message: "Failed to update role",
          error: err,
        });
      }
    });

    app.delete("/users/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;

      try {
        const user = await usersCollection.findOne({ _id: new ObjectId(id) });

        if (!user) {
          return res
            .status(404)
            .send({ success: false, message: "User not found" });
        }

        try {
          const firebaseUser = await admin.auth().getUserByEmail(user.email);
          await admin.auth().deleteUser(firebaseUser.uid);
        } catch (error) {
          console.warn(
            "Firebase user not found or already deleted:",
            error.message
          );
        }

        const result = await usersCollection.deleteOne({
          _id: new ObjectId(id),
        });

        res.send({
          success: true,
          message: "User deleted from MongoDB and Firebase",
          deletedCount: result.deletedCount,
        });
      } catch (err) {
        res.status(500).send({
          success: false,
          message: "Failed to delete user",
          error: err.message,
        });
      }
    });

    app.post("/scholarships", verifyFirebaseToken, async (req, res) => {
      const scholarship = req.body;
      const result = await scholarshipsCollection.insertOne(scholarship);
      res.send(result);
    });

    app.get("/scholarships", async (req, res) => {
      try {
        const scholarships = await scholarshipsCollection.find().toArray();

        const scholarshipsWithRating = await Promise.all(
          scholarships.map(async (sch) => {
            const reviews = await scholarshipsReviewCollection
              .find({ scholarshipId: sch._id.toString() })
              .toArray();

            const avgRating = reviews.length
              ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
              : null;

            return { ...sch, averageRating: avgRating };
          })
        );

        res.send(scholarshipsWithRating);
      } catch (error) {
        res.status(500).send({
          message: "Failed to fetch scholarships",
          error: error.message,
        });
      }
    });

    app.get("/scholarships/:id", verifyFirebaseToken, async (req, res) => {
      const { id } = req.params;

      try {
        const scholarship = await scholarshipsCollection.findOne({
          _id: new ObjectId(id),
        });

        if (!scholarship) {
          return res.status(404).send({ message: "Scholarship not found" });
        }

        res.send(scholarship);
      } catch (error) {
        res.status(500).send({
          message: "Failed to fetch scholarship details",
          error: error.message,
        });
      }
    });

    app.put("/scholarships/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;
      const updatedData = req.body;
      const result = await scholarshipsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: updatedData }
      );
      res.send(result);
    });

    app.delete("/scholarships/:id", verifyFirebaseToken, async (req, res) => {
      try {
        const id = req.params.id;
        const result = await scholarshipsCollection.deleteOne({
          _id: new ObjectId(id),
        });

        if (result.deletedCount === 1) {
          res.send({
            success: true,
            message: "Scholarship deleted successfully",
          });
        } else {
          res
            .status(404)
            .send({ success: false, message: "Scholarship not found" });
        }
      } catch (err) {
        res.status(500).send({ error: "Failed to delete scholarship" });
      }
    });

    app.post("/reviews", verifyFirebaseToken, async (req, res) => {
      const review = req.body;
      const result = await scholarshipsReviewCollection.insertOne(review);
      res.send(result);
    });

    app.get("/reviews", verifyFirebaseToken, async (req, res) => {
      try {
        const reviews = await scholarshipsReviewCollection
          .find()
          .sort({ date: -1 })
          .toArray();

        res.status(200).send(reviews);
      } catch (error) {
        res.status(500).send({
          message: "Failed to fetch all reviews",
          error: error.message,
        });
      }
    });

    app.get(
      "/reviews/byScholarship/:id",
      verifyFirebaseToken,
      async (req, res) => {
        const scholarshipId = req.params.id;

        try {
          const reviews = await scholarshipsReviewCollection
            .find({ scholarshipId: scholarshipId })
            .sort({ date: -1 })
            .toArray();

          res.status(200).send(reviews);
        } catch (error) {
          res.status(500).send({
            message: "Failed to fetch reviews by scholarshipId",
            error: error.message,
          });
        }
      }
    );

    app.get("/reviews/byUser/:email", verifyFirebaseToken, async (req, res) => {
      try {
        const email = req.params.email;
        const reviews = await scholarshipsReviewCollection
          .find({ reviewerEmail: email })
          .toArray();
        res.send(reviews);
      } catch (err) {
        res.status(500).send({ error: "Failed to fetch user reviews" });
      }
    });

    app.put("/reviews/:id", async (req, res) => {
      try {
        const id = req.params.id;
        const { comment, rating, date } = req.body;

        const result = await scholarshipsReviewCollection.updateOne(
          { _id: new ObjectId(id) },
          {
            $set: {
              comment,
              rating,
              date,
            },
          }
        );
        res.send(result);
      } catch (err) {
        res.status(500).send({ error: "Failed to update review" });
      }
    });

    app.delete("/reviews/:id", verifyFirebaseToken, async (req, res) => {
      try {
        const id = req.params.id;
        const result = await scholarshipsReviewCollection.deleteOne({
          _id: new ObjectId(id),
        });
        res.send(result);
      } catch (err) {
        res.status(500).send({ error: "Failed to delete review" });
      }
    });

    app.post(
      "/create-payment-intent",
      verifyFirebaseToken,
      async (req, res) => {
        const { amount } = req.body;
        const paymentIntent = await stripe.paymentIntents.create({
          amount: amount * 100,
          currency: "inr",
          payment_method_types: ["card"],
        });
        res.send({ clientSecret: paymentIntent.client_secret });
      }
    );

    app.post("/applications", verifyFirebaseToken, async (req, res) => {
      const application = req.body;

      try {
        const result = await applicationsCollection.insertOne(application);
        res.status(201).send(result);
      } catch (error) {
        res.status(500).send({
          message: "Failed to submit application",
          error: error.message,
        });
      }
    });

    app.get("/applications", verifyFirebaseToken, async (req, res) => {
      try {
        const applications = await applicationsCollection
          .find()
          .sort({ appliedAt: -1 })
          .toArray();
        res.status(200).send(applications);
      } catch (error) {
        res.status(500).send({
          message: "Failed to fetch applications",
          error: error.message,
        });
      }
    });

    app.get(
      "/applications/byUser/:email",
      verifyFirebaseToken,
      async (req, res) => {
        const email = req.params.email;
        try {
          const userApps = await applicationsCollection
            .find({ userEmail: email })
            .sort({ appliedAt: -1 })
            .toArray();
          res.send(userApps);
        } catch (err) {
          res.status(500).send({
            message: "Failed to fetch user's applications",
            error: err.message,
          });
        }
      }
    );

    app.get("/applications/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;

      try {
        const result = await applicationsCollection.findOne({
          _id: new ObjectId(id),
        });
        if (!result) {
          return res.status(404).send({ message: "Application not found" });
        }
        res.send(result);
      } catch (err) {
        res
          .status(500)
          .send({ message: "Failed to load application", error: err.message });
      }
    });

    app.put(
      "/applications/payment/:id",
      verifyFirebaseToken,
      async (req, res) => {
        const id = req.params.id;
        const paymentInfo = req.body;

        try {
          const result = await applicationsCollection.updateOne(
            { _id: new ObjectId(id) },
            {
              $set: {
                paymentStatus: paymentInfo.paymentStatus,
                transactionId: paymentInfo.transactionId,
                paymentDate: paymentInfo.paymentDate,
              },
            }
          );

          if (result.modifiedCount > 0) {
            res.send({
              success: true,
              message: "Payment info updated",
              modifiedCount: result.modifiedCount,
            });
          } else {
            res
              .status(404)
              .send({ success: false, message: "No application updated" });
          }
        } catch (err) {
          res.status(500).send({
            success: false,
            message: "Update failed",
            error: err.message,
          });
        }
      }
    );

    app.put("/applications/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;
      const updatedData = req.body;

      try {
        const result = await applicationsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: updatedData }
        );

        if (result.modifiedCount > 0) {
          res.send({
            success: true,
            message: "Application updated successfully",
            modifiedCount: result.modifiedCount,
          });
        } else {
          res.status(404).send({
            success: false,
            message: "Application not found or already updated",
          });
        }
      } catch (err) {
        res.status(500).send({
          success: false,
          message: "Failed to update application",
          error: err.message,
        });
      }
    });

    app.patch(
      "/applications/status/:id",
      verifyFirebaseToken,
      async (req, res) => {
        const id = req.params.id;
        const { status } = req.body;

        try {
          const result = await applicationsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { status } }
          );

          if (result.modifiedCount > 0) {
            res.send({
              success: true,
              message: "Status updated",
              modifiedCount: result.modifiedCount,
            });
          } else {
            res.status(404).send({
              success: false,
              message: "Application not found or status unchanged",
            });
          }
        } catch (err) {
          res.status(500).send({
            success: false,
            message: "Failed to update status",
            error: err.message,
          });
        }
      }
    );

    app.patch(
      "/applications/feedback/:id",
      verifyFirebaseToken,
      async (req, res) => {
        const id = req.params.id;
        const { feedback } = req.body;

        try {
          const result = await applicationsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { feedback } }
          );

          if (result.modifiedCount > 0) {
            res.send({
              success: true,
              message: "Feedback updated",
              modifiedCount: result.modifiedCount,
            });
          } else {
            res.status(404).send({
              success: false,
              message: "Application not found or feedback unchanged",
            });
          }
        } catch (err) {
          res.status(500).send({
            success: false,
            message: "Failed to update feedback",
            error: err.message,
          });
        }
      }
    );

    app.delete("/applications/:id", verifyFirebaseToken, async (req, res) => {
      const id = req.params.id;

      try {
        const result = await applicationsCollection.deleteOne({
          _id: new ObjectId(id),
        });
        if (result.deletedCount > 0) {
          res.send({
            success: true,
            message: "Application cancelled",
            deletedCount: result.deletedCount,
          });
        } else {
          res
            .status(404)
            .send({ success: false, message: "Application not found" });
        }
      } catch (err) {
        res.status(500).send({
          success: false,
          message: "Failed to cancel",
          error: err.message,
        });
      }
    });

    // Send a ping to confirm a successful connection
    // await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
    // await client.close();
  }
}
run().catch(console.dir);

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});


