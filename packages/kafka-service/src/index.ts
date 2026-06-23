import { Kafka } from "kafkajs";

const broker = process.env.KAFKA_BROKER ?? "localhost:9092";

export const kafka = new Kafka({
    clientId : "my-omernetes",
    brokers : [broker]
});

